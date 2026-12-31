import { randomUUID } from 'node:crypto';
import type {
  Agent,
  CreateTaskInput,
  MeetingSession,
  Task,
} from '../../../shared/types.js';
import type { OfficeDatabase } from '../db/database.js';
import type { WsHub } from '../ws/hub.js';
import type { AdapterRegistry } from '../adapters/registry.js';

export class TaskService {
  private readonly runningPromises = new Map<string, Promise<void>>();
  private readonly overviewBroadcaster: () => Promise<void>;

  constructor(
    private readonly db: OfficeDatabase,
    private readonly hub: WsHub,
    private readonly adapters: AdapterRegistry,
    overviewBroadcaster: () => Promise<void>
  ) {
    this.overviewBroadcaster = overviewBroadcaster;
  }

  private emitProjectAndOverview(projectId: string): void {
    const project = this.db.recomputeProjectProgress(projectId);
    if (project) {
      this.hub.emit('project:update', project);
    }
    void this.overviewBroadcaster();
  }

  private emitNotification(
    severity: 'info' | 'success' | 'warning' | 'error',
    title: string,
    message: string,
    meta?: { projectId?: string | null; agentId?: string | null; taskId?: string | null }
  ): void {
    this.hub.emit('notification', {
      id: `notif_${randomUUID().slice(0, 8)}`,
      severity,
      title,
      message,
      projectId: meta?.projectId ?? null,
      agentId: meta?.agentId ?? null,
      taskId: meta?.taskId ?? null,
      timestamp: new Date().toISOString(),
    });
  }

  private recordActivity(input: {
    type: 'project' | 'agent' | 'task' | 'meeting' | 'system';
    projectId?: string | null;
    agentId?: string | null;
    taskId?: string | null;
    title: string;
    detail?: string;
    severity?: 'info' | 'success' | 'warning' | 'error';
  }): void {
    const activity = this.db.appendActivity(input);
    this.hub.emit('activity:append', activity);
  }

  private validateAgentForProject(agentId: string, projectId: string, projectName: string): Agent {
    const agent = this.db.getAgent(agentId);
    if (!agent) {
      throw new Error(`Agent not found: ${agentId}`);
    }
    if (agent.projectId !== projectId) {
      throw new Error(
        `Cross-project agent assignment is not allowed: agent "${agent.name}" does not belong to project "${projectName}".`
      );
    }
    return agent;
  }

  public async createTask(input: CreateTaskInput): Promise<{
    task: Task;
    subTasks: Task[];
    meeting: MeetingSession | null;
  }> {
    const project = this.db.getProject(input.projectId);
    if (!project) {
      throw new Error(`Project not found: ${input.projectId}`);
    }

    const rawTitle = input.title?.trim() ?? '';
    const rawDescription = input.description?.trim() ?? '';
    const resolvedTitle =
      rawTitle ||
      (rawDescription
        ? rawDescription.replace(/\s+/g, ' ').slice(0, 60)
        : '');
    if (!resolvedTitle) {
      throw new Error('Task title or description is required');
    }

    let resolvedAgentId = input.agentId ?? null;
    if (resolvedAgentId) {
      this.validateAgentForProject(resolvedAgentId, project.id, project.name);
    } else if (project.agentIds.length > 0) {
      resolvedAgentId = project.agentIds[0];
    }

    if (Array.isArray(input.subTasks) && input.subTasks.length > 0) {
      for (const sub of input.subTasks) {
        if (!sub.agentId) {
          throw new Error(`Sub-task "${sub.title}" must specify an agentId belonging to project "${project.name}".`);
        }
        this.validateAgentForProject(sub.agentId, project.id, project.name);
      }
    }

    const task = this.db.createTask({
      title: resolvedTitle,
      description: rawDescription,
      projectId: input.projectId,
      agentId: resolvedAgentId,
      parentTaskId: input.parentTaskId ?? null,
      priority: input.priority ?? 'medium',
      requirements: input.requirements?.trim() ?? '',
      allowModifyOtherFiles: Boolean(input.allowModifyOtherFiles),
      command: input.command?.trim() || null,
      timeoutSeconds: input.timeoutSeconds,
    });

    this.hub.emit('task:update', task);
    this.recordActivity({
      type: 'task',
      projectId: task.projectId,
      agentId: task.agentId,
      taskId: task.id,
      title: `Task created: ${task.title}`,
      detail: task.description || `Priority: ${task.priority}`,
      severity: 'info',
    });

    const subTasks: Task[] = [];
    let meeting: MeetingSession | null = null;

    if (Array.isArray(input.subTasks) && input.subTasks.length > 0) {
      for (const sub of input.subTasks) {
        const subTask = this.db.createTask({
          title: sub.title.trim(),
          description: sub.description?.trim() ?? '',
          projectId: input.projectId,
          agentId: sub.agentId,
          parentTaskId: task.id,
          priority: input.priority ?? 'medium',
          requirements: sub.requirements?.trim() ?? input.requirements ?? '',
          allowModifyOtherFiles: Boolean(input.allowModifyOtherFiles),
          command: sub.command?.trim() || null,
          timeoutSeconds: input.timeoutSeconds,
        });
        subTasks.push(subTask);
        this.hub.emit('task:update', subTask);
      }
      meeting = this.syncMeetingForParentTask(task.id);
    } else if (task.parentTaskId) {
      meeting = this.syncMeetingForParentTask(task.parentTaskId);
    }

    this.emitProjectAndOverview(task.projectId);

    const shouldDispatch = input.dispatchImmediately !== false;
    if (shouldDispatch) {
      if (subTasks.length > 0) {
        // Dispatch lead task + sub-tasks concurrently to drive live collaboration
        if (task.agentId) {
          this.dispatchTaskInBackground(task.id);
        }
        for (const sub of subTasks) {
          if (sub.agentId) {
            this.dispatchTaskInBackground(sub.id);
          }
        }
      } else if (task.agentId) {
        this.dispatchTaskInBackground(task.id);
      }
    }

    return {
      task: this.db.getTask(task.id) ?? task,
      subTasks: subTasks.map((s) => this.db.getTask(s.id) ?? s),
      meeting,
    };
  }

  public syncMeetingForParentTask(parentTaskId: string): MeetingSession | null {
    const parentTask = this.db.getTask(parentTaskId);
    if (!parentTask || !parentTask.agentId) return null;

    const subTasks = this.db.getSubTasks(parentTaskId);
    if (subTasks.length === 0) return null;

    const subAgentIds = Array.from(
      new Set(
        subTasks
          .map((t) => t.agentId)
          .filter((id): id is string => Boolean(id) && id !== parentTask.agentId)
      )
    );

    if (subAgentIds.length === 0) return null;

    const allTasks = [parentTask, ...subTasks];
    const anyInProgress = allTasks.some((t) => t.status === 'in_progress');
    const anyPending = allTasks.some((t) => t.status === 'pending');
    const anyFailed = allTasks.some((t) => t.status === 'failed');
    const allDone = allTasks.every((t) => t.status === 'completed' || t.status === 'failed');

    let stage = 'Kickoff';
    if (allDone) {
      stage = anyFailed ? 'Blocked / Review' : 'Wrapped Up';
    } else if (anyInProgress) {
      stage = 'Active Collaboration';
    } else if (anyPending) {
      stage = 'Planning & Split';
    }

    const meeting = this.db.upsertMeeting({
      taskId: parentTask.id,
      title: parentTask.title,
      projectId: parentTask.projectId,
      leadAgentId: parentTask.agentId,
      subAgentIds,
      stage,
      active: !allDone,
    });

    this.hub.emit('meeting:update', meeting);
    return meeting;
  }

  public dispatchTaskInBackground(taskId: string): void {
    if (this.runningPromises.has(taskId)) return;
    const promise: Promise<void> = this.executeTask(taskId)
      .then(() => undefined)
      .finally(() => {
        this.runningPromises.delete(taskId);
      });
    this.runningPromises.set(taskId, promise);
  }

  public async waitForTask(taskId: string): Promise<void> {
    const p = this.runningPromises.get(taskId);
    if (p) await p;
  }

  public async executeTask(taskId: string): Promise<Task> {
    const task = this.db.getTask(taskId);
    if (!task) {
      throw new Error(`Task not found: ${taskId}`);
    }
    if (!task.agentId) {
      throw new Error(`Task ${taskId} has no assigned agent`);
    }

    const agent = this.db.getAgent(task.agentId);
    if (!agent) {
      throw new Error(`Assigned agent not found: ${task.agentId}`);
    }

    const project = this.db.getProject(task.projectId);
    if (agent.projectId !== task.projectId) {
      throw new Error(
        `Cross-project agent assignment is not allowed: agent "${agent.name}" does not belong to project "${project?.name ?? task.projectId}".`
      );
    }

    const rawWorkDir = agent.workDir || project?.path || process.cwd();
    const workDir =
      agent.adapterType === 'cli' && rawWorkDir.startsWith('antigravity://')
        ? process.cwd()
        : rawWorkDir;
    const adapter = this.adapters.get(agent.adapterType);
    const now = new Date().toISOString();

    const startedTask = this.db.updateTask(task.id, {
      status: 'in_progress',
      startedAt: now,
      completedAt: null,
      errorMessage: null,
    })!;
    this.hub.emit('task:update', startedTask);

    const updatedAgent = this.db.updateAgent(agent.id, {
      status: 'thinking',
      currentTaskId: startedTask.id,
      currentTaskTitle: startedTask.title,
      taskStartedAt: now,
      lastActivityAt: now,
    })!;
    this.hub.emit('agent:update', updatedAgent);

    if (startedTask.parentTaskId) {
      this.syncMeetingForParentTask(startedTask.parentTaskId);
    } else {
      this.syncMeetingForParentTask(startedTask.id);
    }

    this.emitProjectAndOverview(startedTask.projectId);

    const logCallback = (level: 'info' | 'stdout' | 'stderr' | 'warn' | 'error' | 'system', message: string) => {
      const log = this.db.appendLog({
        agentId: agent.id,
        taskId: startedTask.id,
        level,
        message,
      });
      this.hub.emit('log:append', log);
    };

    const statusCallback = (status: Agent['status']) => {
      const nextAgent = this.db.updateAgent(agent.id, {
        status,
        lastActivityAt: new Date().toISOString(),
      });
      if (nextAgent) {
        this.hub.emit('agent:update', nextAgent);
      }
    };

    const result = await adapter.dispatchTask({
      agent: updatedAgent,
      task: startedTask,
      workDir,
      antigravityProjectId: project?.antigravityProjectId ?? null,
      timeoutSeconds: startedTask.timeoutSeconds,
      onLog: logCallback,
      onStatus: statusCallback,
    });

    const finishedAt = new Date().toISOString();
    const finalStatus = result.success ? 'completed' : 'failed';

    const completedTask = this.db.updateTask(startedTask.id, {
      status: finalStatus,
      resultSummary: result.summary || null,
      errorMessage: result.success ? null : result.errorMessage || 'Task failed',
      completedAt: finishedAt,
    })!;
    this.hub.emit('task:update', completedTask);

    const agentFinalStatus: Agent['status'] = result.cancelled
      ? 'waiting'
      : result.success
        ? 'completed'
        : 'error';

    const finishedAgent = this.db.updateAgent(agent.id, {
      status: agentFinalStatus,
      sessionId: result.sessionId !== undefined ? result.sessionId : agent.sessionId,
      currentTaskId: null,
      currentTaskTitle: null,
      taskStartedAt: null,
      lastActivityAt: finishedAt,
    })!;
    this.hub.emit('agent:update', finishedAgent);

    this.recordActivity({
      type: 'task',
      projectId: completedTask.projectId,
      agentId: agent.id,
      taskId: completedTask.id,
      title: result.success
        ? `Task completed: ${completedTask.title}`
        : result.cancelled
          ? `Task stopped: ${completedTask.title}`
          : `Task failed: ${completedTask.title}`,
      detail: result.success
        ? completedTask.resultSummary ?? 'Completed cleanly'
        : completedTask.errorMessage ?? 'Execution error',
      severity: result.success ? 'success' : result.cancelled ? 'warning' : 'error',
    });

    this.emitNotification(
      result.success ? 'success' : result.cancelled ? 'warning' : 'error',
      result.success ? 'Task Completed' : result.cancelled ? 'Task Stopped' : 'Task Failed',
      `${agent.name}: ${completedTask.title}`,
      { projectId: completedTask.projectId, agentId: agent.id, taskId: completedTask.id }
    );

    if (completedTask.parentTaskId) {
      this.syncMeetingForParentTask(completedTask.parentTaskId);
    } else {
      this.syncMeetingForParentTask(completedTask.id);
    }

    this.emitProjectAndOverview(completedTask.projectId);
    return completedTask;
  }

  public async stopTask(taskId: string): Promise<Task | null> {
    const task = this.db.getTask(taskId);
    if (!task) return null;

    const stoppedLive = await this.adapters.stopAllForTask(taskId);
    if (stoppedLive) {
      await this.waitForTask(taskId);
      return this.db.getTask(taskId);
    }

    // Task was pending or not currently attached to a live handle
    const now = new Date().toISOString();
    const updated = this.db.updateTask(taskId, {
      status: 'failed',
      errorMessage: 'Stopped by user',
      completedAt: now,
    });
    if (updated) {
      this.hub.emit('task:update', updated);
      if (updated.agentId) {
        const agent = this.db.getAgent(updated.agentId);
        if (agent && agent.currentTaskId === updated.id) {
          const cleared = this.db.updateAgent(agent.id, {
            status: 'waiting',
            currentTaskId: null,
            currentTaskTitle: null,
            taskStartedAt: null,
            lastActivityAt: now,
          });
          if (cleared) this.hub.emit('agent:update', cleared);
        }
      }
      if (updated.parentTaskId) {
        this.syncMeetingForParentTask(updated.parentTaskId);
      } else {
        this.syncMeetingForParentTask(updated.id);
      }
      this.emitProjectAndOverview(updated.projectId);
    }
    return updated;
  }

  public async retryTask(taskId: string): Promise<Task | null> {
    const task = this.db.getTask(taskId);
    if (!task) return null;

    await this.adapters.stopAllForTask(taskId);
    await this.waitForTask(taskId);

    const updated = this.db.updateTask(taskId, {
      status: 'pending',
      errorMessage: null,
      resultSummary: null,
      completedAt: null,
      startedAt: null,
      retryCount: task.retryCount + 1,
    });

    if (!updated) return null;
    this.hub.emit('task:update', updated);
    this.recordActivity({
      type: 'task',
      projectId: updated.projectId,
      agentId: updated.agentId,
      taskId: updated.id,
      title: `Retrying task (#${updated.retryCount}): ${updated.title}`,
      detail: 'Re-dispatched to assigned agent',
      severity: 'info',
    });

    if (updated.agentId) {
      this.dispatchTaskInBackground(updated.id);
    }
    this.emitProjectAndOverview(updated.projectId);
    return this.db.getTask(updated.id) ?? updated;
  }

  public async stopAllRunning(): Promise<void> {
    const ids = Array.from(this.runningPromises.keys());
    await Promise.all(ids.map((id) => this.adapters.stopAllForTask(id)));
    await Promise.allSettled(Array.from(this.runningPromises.values()));
  }
}

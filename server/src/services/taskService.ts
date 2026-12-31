import { randomUUID } from 'node:crypto';
import type {
  Agent,
  AgentLog,
  CreateTaskInput,
  DispatchMode,
  LogLevel,
  MeetingSession,
  Project,
  Task,
  TaskMessage,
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

    const dispatchMode: DispatchMode = input.dispatchMode ?? 'auto';

    let resolvedAgentId = input.agentId ?? null;
    if (resolvedAgentId) {
      const validated = this.validateAgentForProject(resolvedAgentId, project.id, project.name);
      if (dispatchMode === 'antigravity_session' && validated.adapterType !== 'antigravity') {
        throw new Error(
          `Antigravity session mode requires a connected Antigravity agent on project "${project.name}".`
        );
      }
    } else if (project.agentIds.length > 0) {
      const projectAgents = project.agentIds
        .map((id) => this.db.getAgent(id))
        .filter((a): a is Agent => a !== null);
      const preferredAg = projectAgents.find(
        (a) => a.adapterType === 'antigravity' && a.connectionMode === 'connected_real'
      );
      if (dispatchMode === 'antigravity_session') {
        if (!preferredAg) {
          throw new Error(
            `No connected Antigravity agent found on project "${project.name}". Switch to Current Session Inbox or add an Antigravity agent.`
          );
        }
        resolvedAgentId = preferredAg.id;
      } else {
        resolvedAgentId = preferredAg?.id ?? project.agentIds[0];
      }
    } else if (dispatchMode === 'antigravity_session') {
      throw new Error(
        `Project "${project.name}" has no Antigravity agent configured for Antigravity session mode.`
      );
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
      dispatchMode,
      model: input.model?.trim() || null,
      timeoutSeconds: input.timeoutSeconds,
    });

    this.hub.emit('task:update', task);

    // Record initial user prompt in task_messages for bidirectional chat context
    const initialParts = [resolvedTitle];
    if (rawDescription && rawDescription !== resolvedTitle) {
      initialParts.push(rawDescription);
    }
    if (task.requirements) {
      initialParts.push(`Requirements:\n${task.requirements}`);
    }
    const initialMsg = this.db.appendTaskMessage({
      taskId: task.id,
      projectId: task.projectId,
      agentId: task.agentId,
      role: 'user',
      content: initialParts.join('\n\n'),
      model: task.model ?? null,
    });
    this.hub.emit('chat:message', initialMsg);
    this.recordActivity({
      type: 'task',
      projectId: task.projectId,
      agentId: task.agentId,
      taskId: task.id,
      title:
        dispatchMode === 'current_session_inbox'
          ? `Queued for Current Session: ${task.title}`
          : `Task created: ${task.title}`,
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
          dispatchMode,
          timeoutSeconds: input.timeoutSeconds,
        });
        subTasks.push(subTask);
        this.hub.emit('task:update', subTask);
      }
      meeting = this.syncMeetingForParentTask(task.id);
    } else if (task.parentTaskId) {
      meeting = this.syncMeetingForParentTask(task.parentTaskId);
    }

    if (dispatchMode === 'current_session_inbox') {
      if (task.agentId) {
        const log = this.db.appendLog({
          agentId: task.agentId,
          taskId: task.id,
          level: 'system',
          message:
            'Queued in Current Session Inbox — waiting for active Antigravity conversation to claim & execute.',
        });
        this.hub.emit('log:append', log);
        const touchedAgent = this.db.updateAgent(task.agentId, {
          lastActivityAt: new Date().toISOString(),
        });
        if (touchedAgent) {
          this.hub.emit('agent:update', touchedAgent);
        }
      }
      this.emitNotification('info', 'Queued for Current Session', task.title, {
        projectId: task.projectId,
        agentId: task.agentId,
        taskId: task.id,
      });
      this.emitProjectAndOverview(task.projectId);
      return {
        task: this.db.getTask(task.id) ?? task,
        subTasks: subTasks.map((s) => this.db.getTask(s.id) ?? s),
        meeting,
      };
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
      onSessionCreated: (sessionId) => {
        const withSession = this.db.updateTask(startedTask.id, {
          externalSessionId: sessionId,
        });
        if (withSession) {
          this.hub.emit('task:update', withSession);
        }
      },
    });

    const finishedAt = new Date().toISOString();
    const finalStatus = result.success ? 'completed' : 'failed';
    const currentTaskState = this.db.getTask(startedTask.id);

    const completedTask = this.db.updateTask(startedTask.id, {
      status: finalStatus,
      externalSessionId:
        result.sessionId !== undefined
          ? result.sessionId
          : (currentTaskState?.externalSessionId ?? null),
      resultSummary: result.summary || null,
      errorMessage: result.success ? null : result.errorMessage || 'Task failed',
      completedAt: finishedAt,
    })!;
    this.hub.emit('task:update', completedTask);

    const replyContent = result.success
      ? (result.assistantReply || result.summary || 'Task completed cleanly.')
      : result.cancelled
        ? 'Task stopped by user.'
        : (result.errorMessage || result.summary || 'Task failed.');
    const assistantMsg = this.db.appendTaskMessage({
      taskId: completedTask.id,
      projectId: completedTask.projectId,
      agentId: agent.id,
      role: 'assistant',
      content: replyContent,
      model: completedTask.model ?? null,
    });
    this.hub.emit('chat:message', assistantMsg);

    const agentFinalStatus: Agent['status'] = result.cancelled
      ? 'waiting'
      : result.success
        ? 'completed'
        : 'error';

    const finishedAgent = this.db.updateAgent(agent.id, {
      status: agentFinalStatus,
      sessionId: agent.sessionId ?? (result.sessionId ?? null),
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

    if (updated.dispatchMode === 'current_session_inbox') {
      if (updated.agentId) {
        const log = this.db.appendLog({
          agentId: updated.agentId,
          taskId: updated.id,
          level: 'system',
          message: `Re-queued in Current Session Inbox (retry #${updated.retryCount}).`,
        });
        this.hub.emit('log:append', log);
      }
      this.emitProjectAndOverview(updated.projectId);
      return this.db.getTask(updated.id) ?? updated;
    }

    if (updated.agentId) {
      this.dispatchTaskInBackground(updated.id);
    }
    this.emitProjectAndOverview(updated.projectId);
    return this.db.getTask(updated.id) ?? updated;
  }

  // ---------------- CURRENT SESSION INBOX & BIDIRECTIONAL CHAT ----------------

  public listInboxTasks(): Task[] {
    return this.db.listPendingInboxItems();
  }

  public getTaskMessages(taskId: string): { task: Task; messages: TaskMessage[] } | null {
    const task = this.db.getTask(taskId);
    if (!task) return null;
    return {
      task,
      messages: this.db.listTaskMessages(taskId, 200),
    };
  }

  public postUserFollowUpMessage(
    taskId: string,
    input: {
      content: string;
      model?: string | null;
      mode?: 'current_session_inbox' | 'antigravity_session';
    }
  ): { message: TaskMessage; task: Task } | null {
    const existing = this.db.getTask(taskId);
    if (!existing) return null;
    const content = input.content.trim();
    if (!content) {
      throw new Error('Message content cannot be empty');
    }

    const nextModel =
      input.model !== undefined ? (input.model?.trim() || null) : (existing.model ?? null);
    const followUpMode = input.mode ?? 'current_session_inbox';

    const message = this.db.appendTaskMessage({
      taskId: existing.id,
      projectId: existing.projectId,
      agentId: existing.agentId,
      role: 'user',
      content,
      model: nextModel,
    });
    this.hub.emit('chat:message', message);

    let updatedTask: Task;
    if (followUpMode === 'antigravity_session') {
      let targetAgent = existing.agentId ? this.db.getAgent(existing.agentId) : null;
      if (!targetAgent || targetAgent.adapterType !== 'antigravity') {
        const project = this.db.getProject(existing.projectId);
        const projectAgents = (project?.agentIds ?? [])
          .map((id) => this.db.getAgent(id))
          .filter((a): a is Agent => a !== null);
        targetAgent =
          projectAgents.find(
            (a) => a.adapterType === 'antigravity' && a.connectionMode === 'connected_real'
          ) ??
          projectAgents.find((a) => a.adapterType === 'antigravity') ??
          null;
      }
      if (!targetAgent) {
        throw new Error(
          'Antigravity follow-up mode requires a connected Antigravity agent on this project.'
        );
      }
      const recentMessages = this.db.listTaskMessages(existing.id, 6);
      const historyText = [
        'Previous conversation context (most recent messages):',
        ...recentMessages.map((m) => `[${m.role.toUpperCase()}] ${m.content}`),
      ].join('\n\n');
      updatedTask = this.db.updateTask(existing.id, {
        agentId: targetAgent.id,
        status: 'pending',
        dispatchMode: 'antigravity_session',
        model: nextModel,
        description: historyText,
        completedAt: null,
        errorMessage: null,
      })!;
      this.hub.emit('task:update', updatedTask);
      this.dispatchTaskInBackground(updatedTask.id);
    } else {
      updatedTask = this.db.updateTask(existing.id, {
        status: 'pending',
        dispatchMode: 'current_session_inbox',
        model: nextModel,
        completedAt: null,
        errorMessage: null,
      })!;
      this.hub.emit('task:update', updatedTask);
      if (updatedTask.agentId) {
        const log = this.db.appendLog({
          agentId: updatedTask.agentId,
          taskId: updatedTask.id,
          level: 'system',
          message: `User follow-up queued in Current Session Inbox: ${content.slice(0, 160)}`,
        });
        this.hub.emit('log:append', log);
        const touchedAgent = this.db.updateAgent(updatedTask.agentId, {
          lastActivityAt: new Date().toISOString(),
        });
        if (touchedAgent) {
          this.hub.emit('agent:update', touchedAgent);
        }
      }
      this.emitNotification('info', 'Follow-up Queued', `${updatedTask.title}: ${content.slice(0, 80)}`, {
        projectId: updatedTask.projectId,
        agentId: updatedTask.agentId,
        taskId: updatedTask.id,
      });
    }

    this.recordActivity({
      type: 'task',
      projectId: updatedTask.projectId,
      agentId: updatedTask.agentId,
      taskId: updatedTask.id,
      title: `Follow-up sent: ${updatedTask.title}`,
      detail: content.slice(0, 160),
      severity: 'info',
    });
    this.emitProjectAndOverview(updatedTask.projectId);
    return {
      message,
      task: this.db.getTask(updatedTask.id) ?? updatedTask,
    };
  }

  public replyToInboxTask(
    taskId: string,
    input: { content: string; markComplete?: boolean; summary?: string; model?: string | null }
  ): { message: TaskMessage; task: Task; agent: Agent | null; project: Project | null } | null {
    const existing = this.db.getTask(taskId);
    if (!existing) return null;
    const content = input.content.trim();
    if (!content) {
      throw new Error('Reply content cannot be empty');
    }

    const now = new Date().toISOString();
    const shouldComplete = input.markComplete !== false;
    const replyModel = input.model?.trim() || existing.model || null;

    const message = this.db.appendTaskMessage({
      taskId: existing.id,
      projectId: existing.projectId,
      agentId: existing.agentId,
      role: 'assistant',
      content,
      model: replyModel,
    });
    this.hub.emit('chat:message', message);

    if (shouldComplete) {
      const summary = input.summary?.trim() || content.slice(0, 400);
      const task = this.db.updateTask(taskId, {
        status: 'completed',
        resultSummary: summary,
        errorMessage: null,
        completedAt: now,
      })!;
      this.hub.emit('task:update', task);

      let agent: Agent | null = null;
      if (task.agentId) {
        agent = this.db.updateAgent(task.agentId, {
          status: 'completed',
          currentTaskId: null,
          currentTaskTitle: null,
          taskStartedAt: null,
          lastActivityAt: now,
        });
        if (agent) this.hub.emit('agent:update', agent);
        const log = this.db.appendLog({
          agentId: task.agentId,
          taskId: task.id,
          level: 'system',
          message: `AI replied and completed task: ${summary.slice(0, 200)}`,
        });
        this.hub.emit('log:append', log);
      }

      this.recordActivity({
        type: 'task',
        projectId: task.projectId,
        agentId: task.agentId,
        taskId: task.id,
        title: `Task completed: ${task.title}`,
        detail: summary.slice(0, 200),
        severity: 'success',
      });

      this.emitNotification(
        'success',
        'AI Replied & Completed',
        `${agent?.name ?? 'Current Session'}: ${task.title}`,
        { projectId: task.projectId, agentId: task.agentId, taskId: task.id }
      );

      const project = this.db.recomputeProjectProgress(task.projectId);
      if (project) this.hub.emit('project:update', project);
      void this.overviewBroadcaster();
      return { message, task, agent, project };
    }

    const task = this.db.updateTask(taskId, {
      status: existing.status === 'pending' ? 'in_progress' : existing.status,
      startedAt: existing.startedAt ?? now,
    })!;
    this.hub.emit('task:update', task);

    let agent: Agent | null = null;
    if (task.agentId) {
      agent = this.db.updateAgent(task.agentId, {
        lastActivityAt: now,
      });
      if (agent) this.hub.emit('agent:update', agent);
    }

    const project = this.db.getProject(task.projectId);
    void this.overviewBroadcaster();
    return { message, task, agent, project };
  }

  public claimInboxTask(taskId: string): { task: Task; agent: Agent | null } | null {
    const existing = this.db.getTask(taskId);
    if (!existing) return null;
    const now = new Date().toISOString();

    const task = this.db.updateTask(taskId, {
      status: 'in_progress',
      startedAt: existing.startedAt ?? now,
      completedAt: null,
      errorMessage: null,
    })!;
    this.hub.emit('task:update', task);

    let agent: Agent | null = null;
    if (task.agentId) {
      agent = this.db.updateAgent(task.agentId, {
        status: 'working',
        currentTaskId: task.id,
        currentTaskTitle: task.title,
        taskStartedAt: now,
        lastActivityAt: now,
      });
      if (agent) {
        this.hub.emit('agent:update', agent);
      }
      const log = this.db.appendLog({
        agentId: task.agentId,
        taskId: task.id,
        level: 'system',
        message: 'Claimed from Current Session Inbox — active Antigravity conversation is executing this task.',
      });
      this.hub.emit('log:append', log);
    }

    this.recordActivity({
      type: 'task',
      projectId: task.projectId,
      agentId: task.agentId,
      taskId: task.id,
      title: `Inbox task claimed: ${task.title}`,
      detail: 'Active chat started executing queued task',
      severity: 'info',
    });

    this.emitProjectAndOverview(task.projectId);
    return { task, agent };
  }

  public appendInboxTaskLog(
    taskId: string,
    input: { level?: LogLevel; message: string }
  ): AgentLog | null {
    const task = this.db.getTask(taskId);
    if (!task) return null;
    const message = input.message.trim();
    if (!message) {
      throw new Error('Log message cannot be empty');
    }

    let targetAgentId = task.agentId;
    if (!targetAgentId) {
      const project = this.db.getProject(task.projectId);
      targetAgentId = project?.agentIds[0] ?? null;
    }
    if (!targetAgentId) {
      throw new Error(`Task ${taskId} has no assigned agent to attach logs to`);
    }

    const log = this.db.appendLog({
      agentId: targetAgentId,
      taskId: task.id,
      level: input.level ?? 'info',
      message,
    });
    this.hub.emit('log:append', log);
    const agent = this.db.updateAgent(targetAgentId, {
      lastActivityAt: new Date().toISOString(),
    });
    if (agent) {
      this.hub.emit('agent:update', agent);
    }
    return log;
  }

  public completeInboxTask(
    taskId: string,
    input: {
      success: boolean;
      summary?: string;
      content?: string;
      errorMessage?: string;
      model?: string | null;
    }
  ): { task: Task; agent: Agent | null; project: Project | null } | null {
    const existing = this.db.getTask(taskId);
    if (!existing) return null;
    const now = new Date().toISOString();
    const success = Boolean(input.success);
    const replyText =
      input.content?.trim() ||
      (success
        ? (input.summary?.trim() || 'Completed via Current Session Inbox')
        : (input.errorMessage?.trim() || input.summary?.trim() || 'Failed in Current Session Inbox'));

    const task = this.db.updateTask(taskId, {
      status: success ? 'completed' : 'failed',
      resultSummary: success ? (input.summary?.trim() || replyText.slice(0, 400)) : (input.summary?.trim() || null),
      errorMessage: success ? null : (input.errorMessage?.trim() || 'Failed in Current Session Inbox'),
      completedAt: now,
    })!;
    this.hub.emit('task:update', task);

    // Ensure an assistant message exists in task_messages so the AI Reply Modal shows the outcome
    const recentMsgs = this.db.listTaskMessages(task.id, 10);
    const lastMsg = recentMsgs[recentMsgs.length - 1];
    if (!lastMsg || lastMsg.role !== 'assistant' || (input.content && lastMsg.content !== input.content.trim())) {
      const assistantMsg = this.db.appendTaskMessage({
        taskId: task.id,
        projectId: task.projectId,
        agentId: task.agentId,
        role: 'assistant',
        content: replyText,
        model: input.model?.trim() || task.model || null,
      });
      this.hub.emit('chat:message', assistantMsg);
    }

    let agent: Agent | null = null;
    if (task.agentId) {
      agent = this.db.updateAgent(task.agentId, {
        status: success ? 'completed' : 'error',
        currentTaskId: null,
        currentTaskTitle: null,
        taskStartedAt: null,
        lastActivityAt: now,
      });
      if (agent) {
        this.hub.emit('agent:update', agent);
      }
      const log = this.db.appendLog({
        agentId: task.agentId,
        taskId: task.id,
        level: success ? 'system' : 'error',
        message: success
          ? `Inbox task completed: ${task.resultSummary}`
          : `Inbox task failed: ${task.errorMessage}`,
      });
      this.hub.emit('log:append', log);
    }

    this.recordActivity({
      type: 'task',
      projectId: task.projectId,
      agentId: task.agentId,
      taskId: task.id,
      title: success ? `Task completed: ${task.title}` : `Task failed: ${task.title}`,
      detail: success ? (task.resultSummary ?? 'Completed') : (task.errorMessage ?? 'Failed'),
      severity: success ? 'success' : 'error',
    });

    this.emitNotification(
      success ? 'success' : 'error',
      success ? 'Task Completed' : 'Task Failed',
      `${agent?.name ?? 'Current Session'}: ${task.title}`,
      { projectId: task.projectId, agentId: task.agentId, taskId: task.id }
    );

    const project = this.db.recomputeProjectProgress(task.projectId);
    if (project) {
      this.hub.emit('project:update', project);
    }
    void this.overviewBroadcaster();
    return { task, agent, project };
  }

  public async stopAllRunning(): Promise<void> {
    const ids = Array.from(this.runningPromises.keys());
    await Promise.all(ids.map((id) => this.adapters.stopAllForTask(id)));
    await Promise.allSettled(Array.from(this.runningPromises.values()));
  }
}

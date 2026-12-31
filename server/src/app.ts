import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import type {
  CreateAgentInput,
  CreateProjectInput,
  CreateTaskInput,
  LogLevel,
  TaskStatus,
  UpdateAgentInput,
  UpdateProjectInput,
  UpdateSettingsInput,
} from '../../shared/types.js';
import { OfficeService } from './services/officeService.js';

export interface CreateAppOptions {
  dbPath?: string;
  skipInitialScan?: boolean;
  defaultWorkspacePath?: string;
  disablePolling?: boolean;
  logger?: boolean;
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname;
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.ts.net') ||
      /^100\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function createApp(options?: CreateAppOptions): Promise<{
  app: FastifyInstance;
  office: OfficeService;
}> {
  const app = Fastify({
    logger: options?.logger ?? false,
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (isAllowedOrigin(origin)) {
        cb(null, true);
      } else {
        cb(new Error('Origin not allowed by CORS'), false);
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  await app.register(websocket);

  const office = new OfficeService({ dbPath: options?.dbPath });
  await office.initialize({
    skipInitialScan: options?.skipInitialScan,
    defaultWorkspacePath: options?.defaultWorkspacePath,
    disablePolling: options?.disablePolling,
  });

  // WebSocket endpoint
  app.get('/ws', { websocket: true }, (socket) => {
    office.hub.addClient(socket);
  });

  // Health & State
  app.get('/api/health', async () => {
    const adapters = await office.discoverAdapters(false);
    return {
      status: 'ok',
      service: 'ai-developer-virtual-office-server',
      nodeVersion: process.version,
      dbPath: office.db.dbPath,
      wsClients: office.hub.clientCount,
      adapters,
      serverTime: new Date().toISOString(),
    };
  });

  app.get('/api/state', async () => {
    return office.getStateSnapshot();
  });

  app.get('/api/overview', async (req) => {
    const query = req.query as { refresh?: string };
    return office.getOverview(query.refresh === '1' || query.refresh === 'true');
  });

  app.get('/api/models', async () => {
    return office.getAvailableModels();
  });

  // Settings & Scan Roots
  app.get('/api/settings', async () => {
    return office.db.getSettings();
  });

  app.put<{ Body: UpdateSettingsInput }>('/api/settings', async (req) => {
    return office.updateSettings(req.body ?? {});
  });

  app.post<{ Body: { path?: string; scanNow?: boolean } }>(
    '/api/settings/scan-roots',
    async (req, reply) => {
      const rootPath = req.body?.path;
      if (!rootPath || !rootPath.trim()) {
        return reply.code(400).send({ error: 'path is required' });
      }
      try {
        const settings = office.addScanRoot(rootPath);
        let scanResult = null;
        if (req.body?.scanNow !== false) {
          scanResult = await office.scanProjects([rootPath], { includeAntigravity: false });
        }
        return { settings, scanResult };
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
      }
    }
  );

  app.delete<{ Body: { path?: string }; Querystring: { path?: string } }>(
    '/api/settings/scan-roots',
    async (req, reply) => {
      const rootPath = req.body?.path || req.query?.path;
      if (!rootPath || !rootPath.trim()) {
        return reply.code(400).send({ error: 'path is required' });
      }
      const settings = office.removeScanRoot(rootPath);
      return { settings };
    }
  );

  // Projects
  app.get('/api/projects', async () => {
    return office.db.listProjects();
  });

  app.get<{ Params: { id: string } }>('/api/projects/:id', async (req, reply) => {
    const project = office.db.getProject(req.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    return {
      project,
      agents: office.db.listAgents().filter((a) => a.projectId === project.id),
      tasks: office.db.listTasks({ projectId: project.id }),
      activities: office.db.listActivities(40, project.id),
    };
  });

  app.post<{ Body: CreateProjectInput }>('/api/projects', async (req, reply) => {
    try {
      const project = await office.createManualProject(req.body);
      return reply.code(201).send(project);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch<{ Params: { id: string }; Body: UpdateProjectInput }>(
    '/api/projects/:id',
    async (req, reply) => {
      const updated = office.updateProject(req.params.id, req.body ?? {});
      if (!updated) return reply.code(404).send({ error: 'Project not found' });
      return updated;
    }
  );

  app.delete<{ Params: { id: string } }>('/api/projects/:id', async (req, reply) => {
    const deleted = office.deleteProject(req.params.id);
    if (!deleted) return reply.code(404).send({ error: 'Project not found' });
    return { deleted: true, id: req.params.id };
  });

  app.post<{ Body?: { roots?: string[] } }>('/api/projects/scan', async (req) => {
    const roots = req.body?.roots;
    return office.scanProjects(roots);
  });

  app.post<{ Params: { id: string } }>('/api/projects/:id/refresh', async (req, reply) => {
    const project = await office.refreshProject(req.params.id);
    if (!project) return reply.code(404).send({ error: 'Project not found' });
    return project;
  });

  // Agents
  app.get('/api/agents', async () => {
    return office.db.listAgents();
  });

  app.post('/api/agents/discover', async () => {
    return office.discoverAndSyncAntigravityAgents();
  });

  app.get<{ Params: { id: string } }>('/api/agents/:id', async (req, reply) => {
    const agent = office.db.getAgent(req.params.id);
    if (!agent) return reply.code(404).send({ error: 'Agent not found' });
    return {
      agent,
      tasks: office.db.listTasks({ agentId: agent.id }),
      logs: office.db.listAgentLogs(agent.id, 200),
    };
  });

  app.post<{ Body: CreateAgentInput }>('/api/agents', async (req, reply) => {
    try {
      const agent = await office.createAgent(req.body);
      return reply.code(201).send(agent);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch<{ Params: { id: string }; Body: UpdateAgentInput }>(
    '/api/agents/:id',
    async (req, reply) => {
      const updated = office.updateAgent(req.params.id, req.body ?? {});
      if (!updated) return reply.code(404).send({ error: 'Agent not found' });
      return updated;
    }
  );

  app.delete<{ Params: { id: string } }>('/api/agents/:id', async (req, reply) => {
    const deleted = await office.deleteAgent(req.params.id);
    if (!deleted) return reply.code(404).send({ error: 'Agent not found' });
    return { deleted: true, id: req.params.id };
  });

  app.post<{ Params: { id: string } }>('/api/agents/:id/start', async (req, reply) => {
    const agent = await office.startAgent(req.params.id);
    if (!agent) return reply.code(404).send({ error: 'Agent not found' });
    return agent;
  });

  app.post<{ Params: { id: string } }>('/api/agents/:id/stop', async (req, reply) => {
    const agent = await office.stopAgent(req.params.id);
    if (!agent) return reply.code(404).send({ error: 'Agent not found' });
    return agent;
  });

  app.get<{
    Params: { id: string };
    Querystring: { limit?: string; taskId?: string };
  }>('/api/agents/:id/logs', async (req, reply) => {
    const agent = office.db.getAgent(req.params.id);
    if (!agent) return reply.code(404).send({ error: 'Agent not found' });
    const limit = req.query.limit ? Number(req.query.limit) : 200;
    return office.db.listAgentLogs(agent.id, Number.isFinite(limit) ? limit : 200, req.query.taskId);
  });

  // Tasks
  app.get<{
    Querystring: { projectId?: string; agentId?: string; status?: TaskStatus };
  }>('/api/tasks', async (req) => {
    return office.db.listTasks({
      projectId: req.query.projectId,
      agentId: req.query.agentId,
      status: req.query.status,
    });
  });

  app.get<{ Params: { id: string } }>('/api/tasks/:id', async (req, reply) => {
    const task = office.db.getTask(req.params.id);
    if (!task) return reply.code(404).send({ error: 'Task not found' });
    const logs = task.agentId ? office.db.listAgentLogs(task.agentId, 200, task.id) : [];
    return {
      task,
      subTasks: office.db.getSubTasks(task.id),
      logs,
    };
  });

  app.post<{ Body: CreateTaskInput }>('/api/tasks', async (req, reply) => {
    const hasTitleOrDesc =
      Boolean(req.body?.title?.trim()) || Boolean(req.body?.description?.trim());
    if (!hasTitleOrDesc || !req.body?.projectId?.trim()) {
      return reply.code(400).send({ error: 'projectId and title (or description) are required' });
    }
    try {
      const result = await office.tasks.createTask(req.body);
      return reply.code(201).send(result);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch<{
    Params: { id: string };
    Body: Partial<{
      title: string;
      description: string;
      agentId: string | null;
      status: TaskStatus;
      priority: 'low' | 'medium' | 'high' | 'urgent';
      requirements: string;
      allowModifyOtherFiles: boolean;
      resultSummary: string | null;
    }>;
  }>('/api/tasks/:id', async (req, reply) => {
    const existing = office.db.getTask(req.params.id);
    if (!existing) return reply.code(404).send({ error: 'Task not found' });

    if (req.body?.agentId) {
      const targetAgent = office.db.getAgent(req.body.agentId);
      if (!targetAgent) {
        return reply.code(400).send({ error: `Agent not found: ${req.body.agentId}` });
      }
      if (targetAgent.projectId !== existing.projectId) {
        return reply.code(400).send({
          error: `Cross-project agent assignment is not allowed: agent "${targetAgent.name}" belongs to a different project.`,
        });
      }
    }

    const patch = { ...(req.body ?? {}) };
    if (patch.title !== undefined) {
      const trimmed = patch.title.trim();
      if (!trimmed) {
        return reply.code(400).send({ error: 'Task title cannot be empty' });
      }
      patch.title = trimmed;
    }

    const updated = office.db.updateTask(req.params.id, patch);
    if (!updated) return reply.code(404).send({ error: 'Task not found' });
    office.hub.emit('task:update', updated);
    const project = office.db.getProject(updated.projectId);
    if (project) office.hub.emit('project:update', project);
    void office.broadcastOverview();
    return updated;
  });

  app.delete<{ Params: { id: string } }>('/api/tasks/:id', async (req, reply) => {
    await office.adapters.stopAllForTask(req.params.id);
    const res = office.db.deleteTask(req.params.id);
    if (!res.deleted) return reply.code(404).send({ error: 'Task not found' });
    office.hub.emit('task:delete', { id: req.params.id });
    if (res.projectId) {
      const project = office.db.getProject(res.projectId);
      if (project) office.hub.emit('project:update', project);
    }
    void office.broadcastOverview();
    return { deleted: true, id: req.params.id };
  });

  app.get<{ Params: { id: string } }>('/api/tasks/:id/messages', async (req, reply) => {
    const result = office.tasks.getTaskMessages(req.params.id);
    if (!result) return reply.code(404).send({ error: 'Task not found' });
    return result;
  });

  app.post<{
    Params: { id: string };
    Body: {
      content?: string;
      model?: string | null;
      mode?: 'current_session_inbox' | 'antigravity_session';
    };
  }>('/api/tasks/:id/messages', async (req, reply) => {
    if (!req.body?.content?.trim()) {
      return reply.code(400).send({ error: 'content is required' });
    }
    try {
      const result = office.tasks.postUserFollowUpMessage(req.params.id, {
        content: req.body.content,
        model: req.body.model,
        mode: req.body.mode,
      });
      if (!result) return reply.code(404).send({ error: 'Task not found' });
      return reply.code(201).send(result);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{ Params: { id: string } }>('/api/tasks/:id/dispatch', async (req, reply) => {
    const task = office.db.getTask(req.params.id);
    if (!task) return reply.code(404).send({ error: 'Task not found' });
    if (!task.agentId) {
      return reply.code(400).send({ error: 'Task must be assigned to an agent before dispatching' });
    }
    const agent = office.db.getAgent(task.agentId);
    if (!agent) {
      return reply.code(400).send({ error: `Assigned agent not found: ${task.agentId}` });
    }
    if (agent.projectId !== task.projectId) {
      return reply.code(400).send({
        error: `Cross-project agent assignment is not allowed: agent "${agent.name}" belongs to a different project.`,
      });
    }
    if (task.dispatchMode === 'current_session_inbox') {
      return reply.code(400).send({
        error:
          'Current Session Inbox tasks stay queued until claimed via POST /api/inbox/:taskId/claim.',
      });
    }
    office.tasks.dispatchTaskInBackground(task.id);
    return { dispatched: true, task: office.db.getTask(task.id) ?? task };
  });

  // Current Session Inbox Queue
  app.get('/api/inbox', async () => {
    return { tasks: office.tasks.listInboxTasks() };
  });

  app.post<{ Params: { taskId: string } }>('/api/inbox/:taskId/claim', async (req, reply) => {
    const claimed = office.tasks.claimInboxTask(req.params.taskId);
    if (!claimed) return reply.code(404).send({ error: 'Task not found' });
    return claimed;
  });

  app.post<{
    Params: { taskId: string };
    Body: { level?: LogLevel; message?: string };
  }>('/api/inbox/:taskId/log', async (req, reply) => {
    if (!req.body?.message?.trim()) {
      return reply.code(400).send({ error: 'message is required' });
    }
    try {
      const log = office.tasks.appendInboxTaskLog(req.params.taskId, {
        level: req.body.level,
        message: req.body.message,
      });
      if (!log) return reply.code(404).send({ error: 'Task not found' });
      return reply.code(201).send(log);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{
    Params: { taskId: string };
    Body: { content?: string; markComplete?: boolean; summary?: string; model?: string | null };
  }>('/api/inbox/:taskId/reply', async (req, reply) => {
    if (!req.body?.content?.trim()) {
      return reply.code(400).send({ error: 'content is required' });
    }
    try {
      const replied = office.tasks.replyToInboxTask(req.params.taskId, {
        content: req.body.content,
        markComplete: req.body.markComplete,
        summary: req.body.summary,
        model: req.body.model,
      });
      if (!replied) return reply.code(404).send({ error: 'Task not found' });
      return reply.code(201).send(replied);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post<{
    Params: { taskId: string };
    Body: {
      success?: boolean;
      summary?: string;
      content?: string;
      errorMessage?: string;
      model?: string | null;
    };
  }>('/api/inbox/:taskId/complete', async (req, reply) => {
    if (typeof req.body?.success !== 'boolean') {
      return reply.code(400).send({ error: 'success (boolean) is required' });
    }
    const completed = office.tasks.completeInboxTask(req.params.taskId, {
      success: req.body.success,
      summary: req.body.summary,
      content: req.body.content,
      errorMessage: req.body.errorMessage,
      model: req.body.model,
    });
    if (!completed) return reply.code(404).send({ error: 'Task not found' });
    return completed;
  });

  app.post<{ Params: { id: string } }>('/api/tasks/:id/stop', async (req, reply) => {
    const task = await office.tasks.stopTask(req.params.id);
    if (!task) return reply.code(404).send({ error: 'Task not found' });
    return task;
  });

  app.post<{ Params: { id: string } }>('/api/tasks/:id/retry', async (req, reply) => {
    const task = await office.tasks.retryTask(req.params.id);
    if (!task) return reply.code(404).send({ error: 'Task not found' });
    return task;
  });

  // Meetings
  app.get<{ Querystring: { active?: string } }>('/api/meetings', async (req) => {
    const activeOnly = req.query.active === '1' || req.query.active === 'true';
    return office.db.listMeetings(activeOnly);
  });

  app.post<{ Params: { id: string } }>('/api/meetings/:id/end', async (req, reply) => {
    const meeting = office.db.endMeeting(req.params.id);
    if (!meeting) return reply.code(404).send({ error: 'Meeting not found' });
    office.hub.emit('meeting:update', meeting);
    void office.broadcastOverview();
    return meeting;
  });

  // Activities
  app.get<{ Querystring: { limit?: string; projectId?: string } }>('/api/activities', async (req) => {
    const limit = req.query.limit ? Number(req.query.limit) : 60;
    return office.db.listActivities(Number.isFinite(limit) ? limit : 60, req.query.projectId);
  });

  app.addHook('onClose', async () => {
    await office.shutdown();
  });

  return { app, office };
}

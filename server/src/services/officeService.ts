import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
  AdapterDiscoveryResult,
  AdapterType,
  Agent,
  CreateAgentInput,
  CreateProjectInput,
  ModelsResponse,
  OfficeAlert,
  OfficeOverview,
  OfficeSettings,
  OfficeStateSnapshot,
  Project,
  TaskStatus,
  UpdateAgentInput,
  UpdateProjectInput,
  UpdateSettingsInput,
} from '../../../shared/types.js';
import { AVATAR_PALETTE, OfficeDatabase } from '../db/database.js';
import { AdapterRegistry } from '../adapters/registry.js';
import { WsHub } from '../ws/hub.js';
import { inspectProjectDirectory, scanProjectRoots } from './projectScanner.js';
import { TaskService } from './taskService.js';

export interface AntigravitySyncResult {
  available: boolean;
  detail: string;
  projectsSynced: number;
  projectsCreated: number;
  agentsSynced: number;
  agentsCreated: number;
  importedAgents: Agent[];
}

export class OfficeService {
  public readonly db: OfficeDatabase;
  public readonly hub: WsHub;
  public readonly adapters: AdapterRegistry;
  public readonly tasks: TaskService;
  private cachedAdapters: AdapterDiscoveryResult[] = [];
  private lastDiscoveryAt = 0;
  private closed = false;
  private defaultWorkspacePath: string | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private pollingInFlight = false;

  constructor(options?: { dbPath?: string }) {
    this.db = new OfficeDatabase(options?.dbPath);
    this.hub = new WsHub();
    this.adapters = new AdapterRegistry({
      getApiUrl: () => this.db.getSettings().antigravityApiUrl,
      getDefaultWorkspacePath: () => this.defaultWorkspacePath,
    });
    this.tasks = new TaskService(this.db, this.hub, this.adapters, () => this.broadcastOverview());
    this.hub.setSnapshotProvider(() => this.getStateSnapshot());
  }

  public async initialize(options?: {
    skipInitialScan?: boolean;
    defaultWorkspacePath?: string;
    disablePolling?: boolean;
  }): Promise<void> {
    this.defaultWorkspacePath = options?.defaultWorkspacePath
      ? resolve(options.defaultWorkspacePath)
      : null;

    await this.discoverAdapters(true);

    if (!options?.skipInitialScan) {
      const settings = this.db.getSettings();
      const existingProjects = this.db.listProjects();

      if (settings.autoScanOnStartup && settings.scanRoots.length > 0) {
        await this.scanProjects();
      } else {
        if (existingProjects.length === 0 && this.defaultWorkspacePath) {
          if (existsSync(this.defaultWorkspacePath)) {
            await this.addOrRefreshProjectFromPath(this.defaultWorkspacePath);
          }
        }
        // Automatically discover and sync current Antigravity projects & connected_real sessions on startup
        await this.syncAntigravityProjectsAndAgents({ broadcastStateSync: false });
      }
    }

    // Reconcile any stale in-progress tasks left over from a previous server crash
    const staleTasks = this.db.listTasks({ status: 'in_progress' });
    for (const stale of staleTasks) {
      this.db.updateTask(stale.id, {
        status: 'failed',
        errorMessage: 'Interrupted by server restart',
        completedAt: new Date().toISOString(),
      });
    }
    const agents = this.db.listAgents();
    for (const agent of agents) {
      if (
        agent.adapterType !== 'antigravity' &&
        (agent.status === 'working' || agent.status === 'thinking')
      ) {
        this.db.updateAgent(agent.id, {
          status: 'waiting',
          currentTaskId: null,
          currentTaskTitle: null,
          taskStartedAt: null,
        });
      }
    }

    if (!options?.disablePolling) {
      this.startAntigravityPoller();
    }
  }

  private startAntigravityPoller(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.pollConnectedAntigravityAgents(false);
    }, 20_000);
    this.pollTimer.unref();
  }

  public async pollConnectedAntigravityAgents(force = false): Promise<number> {
    if (this.closed || this.pollingInFlight) return 0;

    if (!force) {
      const hasWsClients = this.hub.clientCount > 0;
      const inProgressTasks = this.db.listTasks({ status: 'in_progress' });
      const hasActiveAgTask = inProgressTasks.some((t) => {
        if (!t.agentId) return false;
        const a = this.db.getAgent(t.agentId);
        return a?.adapterType === 'antigravity';
      });
      if (!hasWsClients && !hasActiveAgTask) {
        return 0;
      }
    }

    const connectedAgents = this.db
      .listAgents()
      .filter((a) => a.adapterType === 'antigravity' && a.connectionMode === 'connected_real' && a.sessionId);
    if (connectedAgents.length === 0) return 0;

    this.pollingInFlight = true;
    try {
      const discovery = await this.adapters.getAntigravity().discoverProjects({
        workspaceProjectId: process.env.ANTIGRAVITY_PROJECT_ID?.trim() || null,
        workspacePath: this.defaultWorkspacePath,
      });
      if (this.closed || !discovery.available) return 0;

      const bySessionId = new Map(discovery.sessions.map((s) => [s.sessionId, s]));
      let updatedCount = 0;

      for (const agent of connectedAgents) {
        if (!agent.sessionId) continue;
        // Skip agents actively managed by an in-flight TaskService poll loop
        if (agent.currentTaskId) continue;
        const live = bySessionId.get(agent.sessionId);
        if (!live) continue;

        let nextStatus = live.status;
        if (agent.status === 'working' && live.runState === 'RUN_STATE_IDLE') {
          nextStatus = 'completed';
        }

        const nextInfo = `Antigravity conversation ${live.sessionId.slice(0, 8)} (${live.runState ?? 'RUN_STATE_IDLE'})`;
        const nextActivity = live.lastActivityAt ?? agent.lastActivityAt;

        if (
          agent.status !== nextStatus ||
          agent.adapterInfo !== nextInfo ||
          agent.lastActivityAt !== nextActivity
        ) {
          const updated = this.db.updateAgent(agent.id, {
            status: nextStatus,
            adapterInfo: nextInfo,
            lastActivityAt: nextActivity,
          });
          if (updated) {
            updatedCount++;
            this.hub.emit('agent:update', updated);
          }
        }
      }

      if (updatedCount > 0) {
        await this.broadcastOverview();
      }
      return updatedCount;
    } catch {
      return 0;
    } finally {
      this.pollingInFlight = false;
    }
  }

  public async shutdown(): Promise<void> {
    this.closed = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    await this.tasks.stopAllRunning();
    this.hub.closeAll();
    this.db.close();
  }

  public async discoverAdapters(force = false): Promise<AdapterDiscoveryResult[]> {
    const now = Date.now();
    if (!force && this.cachedAdapters.length > 0 && now - this.lastDiscoveryAt < 10_000) {
      return this.cachedAdapters;
    }
    this.cachedAdapters = await this.adapters.discoverAll();
    this.lastDiscoveryAt = now;
    return this.cachedAdapters;
  }

  public async getAvailableModels(): Promise<ModelsResponse> {
    const adapters = await this.discoverAdapters(false);
    const ag = adapters.find((a) => a.adapterType === 'antigravity');
    const antigravityAvailable = Boolean(ag?.available);
    return {
      antigravityAvailable,
      models: [
        {
          id: 'auto',
          label: '当前默认模型',
          tier: 'auto',
          provider: 'antigravity',
          available: antigravityAvailable,
        },
        {
          id: 'pro',
          label: 'Gemini Pro (Antigravity)',
          tier: 'pro',
          provider: 'antigravity',
          available: antigravityAvailable,
        },
        {
          id: 'flash',
          label: 'Gemini Flash (Antigravity)',
          tier: 'flash',
          provider: 'antigravity',
          available: antigravityAvailable,
        },
        {
          id: 'flash_lite',
          label: 'Gemini Flash Lite (Antigravity)',
          tier: 'flash_lite',
          provider: 'antigravity',
          available: antigravityAvailable,
        },
      ],
      logLocations: {
        dbPath: this.db.dbPath,
        devLogPath: process.env.OFFICE_DEV_LOG_PATH || '/tmp/office-server.log',
      },
    };
  }

  public async getOverview(forceAdapterRefresh = false): Promise<OfficeOverview> {
    const projects = this.db.listProjects();
    const agents = this.db.listAgents();
    const tasks = this.db.listTasks();
    const meetings = this.db.listMeetings(true);
    const adapters = await this.discoverAdapters(forceAdapterRefresh);

    const tasksByStatus: Record<TaskStatus, number> = {
      pending: 0,
      in_progress: 0,
      review: 0,
      completed: 0,
      failed: 0,
    };
    for (const task of tasks) {
      tasksByStatus[task.status] = (tasksByStatus[task.status] ?? 0) + 1;
    }

    const alerts: OfficeAlert[] = [];
    for (const agent of agents) {
      if (agent.status === 'error') {
        alerts.push({
          id: `alert_agent_${agent.id}`,
          severity: 'error',
          title: `Agent Error: ${agent.name}`,
          message: agent.adapterInfo || 'Last task encountered an error',
          projectId: agent.projectId,
          agentId: agent.id,
          timestamp: agent.lastActivityAt,
        });
      }
    }
    for (const task of tasks) {
      if (task.status === 'failed') {
        alerts.push({
          id: `alert_task_${task.id}`,
          severity: 'error',
          title: `Failed Task: ${task.title}`,
          message: task.errorMessage || 'Task failed',
          projectId: task.projectId,
          agentId: task.agentId,
          taskId: task.id,
          timestamp: task.completedAt || task.createdAt,
        });
      }
    }

    return {
      totalProjects: projects.length,
      activeProjects: projects.filter((p) => p.stage === 'active' || p.taskStats.inProgress > 0)
        .length,
      totalAgents: agents.length,
      onlineAgents: agents.filter((a) => a.status !== 'offline').length,
      workingAgents: agents.filter((a) => a.status === 'working' || a.status === 'thinking').length,
      errorAgents: agents.filter((a) => a.status === 'error').length,
      tasksByStatus,
      activeMeetings: meetings.length,
      adapters,
      alerts: alerts.slice(0, 20),
    };
  }

  public async broadcastOverview(): Promise<void> {
    if (this.closed) return;
    try {
      const overview = await this.getOverview(false);
      if (!this.closed) {
        this.hub.emit('overview:update', overview);
      }
    } catch {
      // Ignore late background broadcasts after shutdown
    }
  }

  public async broadcastStateSync(): Promise<void> {
    if (this.closed) return;
    try {
      const snapshot = await this.getStateSnapshot();
      if (!this.closed) {
        this.hub.emit('state:sync', snapshot);
      }
    } catch {
      // Ignore late background broadcasts after shutdown
    }
  }

  public async getStateSnapshot(): Promise<OfficeStateSnapshot> {
    return {
      settings: this.db.getSettings(),
      projects: this.db.listProjects(),
      agents: this.db.listAgents(),
      tasks: this.db.listTasks(),
      meetings: this.db.listMeetings(false),
      activities: this.db.listActivities(60),
      overview: await this.getOverview(false),
      serverTime: new Date().toISOString(),
    };
  }

  // ---------------- SETTINGS ----------------

  public updateSettings(patch: UpdateSettingsInput): OfficeSettings {
    const current = this.db.getSettings();
    const next = this.db.saveSettings({
      scanRoots: patch.scanRoots ?? current.scanRoots,
      antigravityApiUrl:
        patch.antigravityApiUrl !== undefined ? patch.antigravityApiUrl : current.antigravityApiUrl,
      defaultTaskTimeoutSeconds:
        patch.defaultTaskTimeoutSeconds ?? current.defaultTaskTimeoutSeconds,
      autoScanOnStartup: patch.autoScanOnStartup ?? current.autoScanOnStartup,
    });
    this.hub.emit('settings:update', next);
    void this.discoverAdapters(true)
      .then(() => {
        if (!this.closed) return this.broadcastOverview();
      })
      .catch(() => {
        // Ignore if shutting down
      });
    return next;
  }

  public addScanRoot(rootPath: string): OfficeSettings {
    const trimmed = rootPath.trim();
    if (!trimmed) throw new Error('Scan root path cannot be empty');
    const resolvedPath = resolve(trimmed);
    if (!existsSync(resolvedPath)) {
      throw new Error(`Directory does not exist: ${resolvedPath}`);
    }
    const current = this.db.getSettings();
    return this.updateSettings({
      scanRoots: [...current.scanRoots, resolvedPath],
    });
  }

  public removeScanRoot(rootPath: string): OfficeSettings {
    const target = resolve(rootPath.trim());
    const current = this.db.getSettings();
    return this.updateSettings({
      scanRoots: current.scanRoots.filter((r) => resolve(r) !== target),
    });
  }

  // ---------------- PROJECTS ----------------

  private ensureDefaultAgentForProject(project: Project): Agent | null {
    if (project.agentIds.length > 0) return null;
    const agentsCount = this.db.listAgents().length;
    const avatarColor = AVATAR_PALETTE[agentsCount % AVATAR_PALETTE.length];

    const agent = this.db.createAgent({
      name: `${project.name} Lead`,
      role: 'Project Engineer',
      projectId: project.id,
      status: 'waiting',
      connectionMode: 'spawned_real',
      adapterType: 'cli',
      adapterInfo: `Local CLI runner bound to ${project.path}`,
      workDir: project.path.startsWith('antigravity://') ? null : project.path,
      avatarColor,
    });
    this.hub.emit('agent:update', agent);
    return agent;
  }

  public async addOrRefreshProjectFromPath(
    projectPath: string,
    overrides?: Partial<CreateProjectInput>
  ): Promise<{ project: Project; created: boolean }> {
    const trimmed = projectPath.trim();
    const isUri = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
    const absPath = isUri ? trimmed : resolve(trimmed);
    const inspected =
      !isUri && existsSync(absPath)
        ? await inspectProjectDirectory(absPath)
        : {
            name: overrides?.name?.trim() || absPath.split('/').pop() || 'Project',
            path: absPath,
            description: overrides?.description?.trim() || '',
            techStack: overrides?.techStack ?? [],
            isGitRepo: false,
            gitBranch: null,
            gitRemote: null,
            recentCommits: [],
            fileChanges: [],
            readmeSummary: null,
            checklistStats: null,
            lastActivityAt: new Date().toISOString(),
          };

    const { project, created } = this.db.upsertProject({
      name: overrides?.name?.trim() || inspected.name,
      path: inspected.path,
      description: overrides?.description?.trim() || inspected.description,
      techStack:
        overrides?.techStack && overrides.techStack.length > 0
          ? overrides.techStack
          : inspected.techStack,
      isGitRepo: inspected.isGitRepo,
      gitBranch: inspected.gitBranch,
      gitRemote: inspected.gitRemote,
      recentCommits: inspected.recentCommits,
      fileChanges: inspected.fileChanges,
      readmeSummary: inspected.readmeSummary,
      checklistStats: inspected.checklistStats,
      workstationSlot: overrides?.workstationSlot,
      source: overrides ? 'manual' : 'local',
      lastActivityAt: inspected.lastActivityAt,
    });

    if (created) {
      this.ensureDefaultAgentForProject(project);
    }

    const refreshed = this.db.getProject(project.id)!;
    this.hub.emit('project:update', refreshed);
    return { project: refreshed, created };
  }

  public async syncAntigravityProjectsAndAgents(options?: {
    broadcastStateSync?: boolean;
  }): Promise<AntigravitySyncResult> {
    const discovery = await this.adapters.getAntigravity().discoverProjects({
      workspaceProjectId: process.env.ANTIGRAVITY_PROJECT_ID?.trim() || null,
      workspacePath: this.defaultWorkspacePath,
      maxProjects: 12,
      maxSessionsPerProject: 3,
    });

    if (!discovery.available) {
      return {
        available: false,
        detail: discovery.detail,
        projectsSynced: 0,
        projectsCreated: 0,
        agentsSynced: 0,
        agentsCreated: 0,
        importedAgents: [],
      };
    }

    let projectsSynced = 0;
    let projectsCreated = 0;
    let agentsSynced = 0;
    let agentsCreated = 0;
    const importedAgents: Agent[] = [];

    for (const agProj of discovery.projects) {
      const existingByAgId = this.db.getProjectByAntigravityId(agProj.antigravityProjectId);
      const existingByPath = agProj.resolvedLocalPath
        ? this.db.getProjectByPath(agProj.resolvedLocalPath)
        : null;
      const existing = existingByAgId ?? existingByPath;

      const candidateLocalPath =
        agProj.resolvedLocalPath ??
        (existing && !existing.path.startsWith('antigravity://') && existsSync(existing.path)
          ? existing.path
          : null);

      let syncedProject: Project;
      let created: boolean;

      if (candidateLocalPath && existsSync(candidateLocalPath)) {
        const inspected = await inspectProjectDirectory(candidateLocalPath);
        const mergedStack = Array.from(new Set(['Antigravity', ...inspected.techStack])).slice(0, 8);
        const res = this.db.upsertProject({
          name: existing?.name || agProj.name || inspected.name,
          path: inspected.path,
          description: existing?.description || inspected.description || agProj.description,
          techStack: mergedStack,
          isGitRepo: inspected.isGitRepo,
          gitBranch: inspected.gitBranch,
          gitRemote: inspected.gitRemote,
          recentCommits: inspected.recentCommits,
          fileChanges: inspected.fileChanges,
          readmeSummary: inspected.readmeSummary,
          checklistStats: inspected.checklistStats,
          antigravityProjectId: agProj.antigravityProjectId,
          source: 'antigravity',
          lastActivityAt:
            agProj.lastActivityAt > inspected.lastActivityAt
              ? agProj.lastActivityAt
              : inspected.lastActivityAt,
        });
        syncedProject = res.project;
        created = res.created;
      } else {
        const honestUri = `antigravity://project/${agProj.antigravityProjectId}`;
        const res = this.db.upsertProject({
          name: existing?.name || agProj.name,
          path: existing?.path || honestUri,
          description: existing?.description || agProj.description,
          techStack: Array.from(new Set(['Antigravity', ...(existing?.techStack ?? [])])).slice(0, 8),
          isGitRepo: existing?.isGitRepo ?? false,
          gitBranch: existing?.gitBranch ?? null,
          gitRemote: existing?.gitRemote ?? null,
          recentCommits: existing?.recentCommits ?? [],
          fileChanges: existing?.fileChanges ?? [],
          readmeSummary: existing?.readmeSummary ?? null,
          checklistStats: existing?.checklistStats ?? null,
          antigravityProjectId: agProj.antigravityProjectId,
          source: 'antigravity',
          lastActivityAt: agProj.lastActivityAt,
        });
        syncedProject = res.project;
        created = res.created;
      }

      projectsSynced++;
      if (created) projectsCreated++;

      // Sync Antigravity conversations as connected_real agents on this project
      const agentWorkDir = syncedProject.path.startsWith('antigravity://')
        ? null
        : syncedProject.path;

      for (const session of agProj.sessions) {
        const existingAgent = this.db.getAgentBySessionId(session.sessionId);
        const infoText = `Antigravity conversation ${session.sessionId.slice(0, 8)} (${session.runState ?? 'RUN_STATE_IDLE'})`;

        if (existingAgent) {
          const nextStatus =
            existingAgent.status === 'working' && session.runState === 'RUN_STATE_IDLE'
              ? 'completed'
              : session.status;
          const updatedAgent = this.db.updateAgent(existingAgent.id, {
            projectId: syncedProject.id,
            status: existingAgent.currentTaskId ? existingAgent.status : nextStatus,
            connectionMode: 'connected_real',
            adapterType: 'antigravity',
            workDir: agentWorkDir,
            adapterInfo: infoText,
            lastActivityAt: session.lastActivityAt ?? existingAgent.lastActivityAt,
          });
          if (updatedAgent) {
            agentsSynced++;
            this.hub.emit('agent:update', updatedAgent);
          }
        } else {
          const createdAgent = this.db.createAgent({
            name: session.title.slice(0, 32),
            role: 'Antigravity Agent',
            projectId: syncedProject.id,
            status: session.status,
            connectionMode: 'connected_real',
            adapterType: 'antigravity',
            sessionId: session.sessionId,
            workDir: agentWorkDir,
            adapterInfo: infoText,
          });
          agentsSynced++;
          agentsCreated++;
          importedAgents.push(createdAgent);
          this.hub.emit('agent:update', createdAgent);
        }
      }

      const refreshed = this.db.getProject(syncedProject.id)!;
      this.hub.emit('project:update', refreshed);
    }

    // Also sync any standalone Antigravity sessions not bound to a metadata.projectId
    const standaloneSessions = discovery.sessions.filter((s) => !s.projectId).slice(0, 5);
    for (const session of standaloneSessions) {
      const existingAgent = this.db.getAgentBySessionId(session.sessionId);
      const infoText = `Antigravity conversation ${session.sessionId.slice(0, 8)} (${session.runState ?? 'RUN_STATE_IDLE'})`;
      if (existingAgent) {
        const updatedAgent = this.db.updateAgent(existingAgent.id, {
          status: existingAgent.currentTaskId ? existingAgent.status : session.status,
          connectionMode: 'connected_real',
          adapterType: 'antigravity',
          adapterInfo: infoText,
          lastActivityAt: session.lastActivityAt ?? existingAgent.lastActivityAt,
        });
        if (updatedAgent) {
          agentsSynced++;
          this.hub.emit('agent:update', updatedAgent);
        }
      } else {
        const createdAgent = this.db.createAgent({
          name: session.title.slice(0, 32),
          role: 'Antigravity Session',
          projectId: null,
          status: session.status,
          connectionMode: 'connected_real',
          adapterType: 'antigravity',
          sessionId: session.sessionId,
          workDir: null,
          adapterInfo: infoText,
        });
        agentsSynced++;
        agentsCreated++;
        importedAgents.push(createdAgent);
        this.hub.emit('agent:update', createdAgent);
      }
    }

    await this.discoverAdapters(true);
    await this.broadcastOverview();
    if (options?.broadcastStateSync) {
      await this.broadcastStateSync();
    }

    return {
      available: true,
      detail: discovery.detail,
      projectsSynced,
      projectsCreated,
      agentsSynced,
      agentsCreated,
      importedAgents,
    };
  }

  public async scanProjects(
    explicitRoots?: string[],
    options?: { includeAntigravity?: boolean }
  ): Promise<{
    scannedCount: number;
    localScannedCount: number;
    createdCount: number;
    antigravityProjectsCount: number;
    antigravityAgentsCount: number;
    antigravityAvailable: boolean;
    projects: Project[];
  }> {
    const roots =
      explicitRoots && explicitRoots.length > 0
        ? explicitRoots
        : this.db.getSettings().scanRoots;

    const scanned = await scanProjectRoots(roots, 2);
    let createdCount = 0;

    for (const item of scanned) {
      const { project, created } = this.db.upsertProject({
        name: item.name,
        path: item.path,
        description: item.description,
        techStack: item.techStack,
        isGitRepo: item.isGitRepo,
        gitBranch: item.gitBranch,
        gitRemote: item.gitRemote,
        recentCommits: item.recentCommits,
        fileChanges: item.fileChanges,
        readmeSummary: item.readmeSummary,
        checklistStats: item.checklistStats,
        source: 'local',
        lastActivityAt: item.lastActivityAt,
      });
      if (created) {
        createdCount++;
        this.ensureDefaultAgentForProject(project);
      }
      const updated = this.db.getProject(project.id)!;
      this.hub.emit('project:update', updated);
    }

    const shouldSyncAntigravity = options?.includeAntigravity !== false;
    const agSync: AntigravitySyncResult = shouldSyncAntigravity
      ? await this.syncAntigravityProjectsAndAgents({ broadcastStateSync: false })
      : {
          available: false,
          detail: 'Skipped Antigravity sync for targeted root scan',
          projectsSynced: 0,
          projectsCreated: 0,
          agentsSynced: 0,
          agentsCreated: 0,
          importedAgents: [],
        };
    createdCount += agSync.projectsCreated;

    const detailParts: string[] = [];
    if (roots.length > 0) {
      detailParts.push(
        `Scanned ${roots.length} local root${roots.length === 1 ? '' : 's'} (${scanned.length} local repo${scanned.length === 1 ? '' : 's'})`
      );
    }
    if (shouldSyncAntigravity && agSync.available) {
      detailParts.push(
        `Synced ${agSync.projectsSynced} Antigravity project${agSync.projectsSynced === 1 ? '' : 's'} & ${agSync.agentsSynced} connected session${agSync.agentsSynced === 1 ? '' : 's'}`
      );
    } else if (shouldSyncAntigravity && roots.length === 0) {
      detailParts.push(
        'No local scan roots configured and Antigravity ConversationService unavailable'
      );
    }

    const activity = this.db.appendActivity({
      type: 'project',
      title: `Office Sync Complete (${this.db.listProjects().length} projects)`,
      detail: detailParts.join(' · '),
      severity: 'info',
    });
    this.hub.emit('activity:append', activity);
    await this.broadcastOverview();
    await this.broadcastStateSync();

    return {
      scannedCount: scanned.length + agSync.projectsSynced,
      localScannedCount: scanned.length,
      createdCount,
      antigravityProjectsCount: agSync.projectsSynced,
      antigravityAgentsCount: agSync.agentsSynced,
      antigravityAvailable: agSync.available,
      projects: this.db.listProjects(),
    };
  }

  public async createManualProject(input: CreateProjectInput): Promise<Project> {
    if (!input.name?.trim() || !input.path?.trim()) {
      throw new Error('Project name and path are required');
    }
    const { project } = await this.addOrRefreshProjectFromPath(input.path, input);
    const activity = this.db.appendActivity({
      type: 'project',
      projectId: project.id,
      title: `Project added: ${project.name}`,
      detail: project.path,
      severity: 'success',
    });
    this.hub.emit('activity:append', activity);
    await this.broadcastOverview();
    return project;
  }

  public async refreshProject(id: string): Promise<Project | null> {
    const existing = this.db.getProject(id);
    if (!existing) return null;
    if (existing.path.startsWith('antigravity://')) {
      await this.syncAntigravityProjectsAndAgents({ broadcastStateSync: false });
      return this.db.getProject(id);
    }
    const { project } = await this.addOrRefreshProjectFromPath(existing.path, {
      name: existing.name,
      description: existing.description,
    });
    await this.broadcastOverview();
    return project;
  }

  public updateProject(id: string, patch: UpdateProjectInput): Project | null {
    const updated = this.db.updateProject(id, patch);
    if (updated) {
      this.hub.emit('project:update', updated);
      void this.broadcastOverview();
    }
    return updated;
  }

  public deleteProject(id: string): boolean {
    const deleted = this.db.deleteProject(id);
    if (deleted) {
      this.hub.emit('project:delete', { id });
      void this.broadcastOverview();
    }
    return deleted;
  }

  // ---------------- AGENTS ----------------

  public async createAgent(input: CreateAgentInput): Promise<Agent> {
    if (!input.name?.trim() || !input.role?.trim()) {
      throw new Error('Agent name and role are required');
    }
    const project = input.projectId ? this.db.getProject(input.projectId) : null;
    const adapterType: AdapterType = input.adapterType ?? 'cli';
    const adapter = this.adapters.get(adapterType);

    const projectWorkDir =
      project && !project.path.startsWith('antigravity://') ? project.path : null;
    const workDir = input.workDir?.trim() || projectWorkDir || process.cwd();
    const created = this.db.createAgent({
      name: input.name.trim(),
      role: input.role.trim(),
      projectId: project?.id ?? null,
      adapterType,
      workDir,
      avatarColor: input.avatarColor,
      parentAgentId: input.parentAgentId ?? null,
      commandTemplate: input.commandTemplate ?? null,
      sessionId: input.sessionId ?? null,
    });

    const started = await adapter.startAgent(created);
    const updated = this.db.updateAgent(created.id, {
      status: started.status,
      connectionMode: started.connectionMode,
      sessionId: started.sessionId ?? created.sessionId,
      adapterInfo: started.adapterInfo,
    })!;

    this.hub.emit('agent:update', updated);
    if (updated.projectId) {
      const refreshedProject = this.db.getProject(updated.projectId);
      if (refreshedProject) this.hub.emit('project:update', refreshedProject);
    }

    const activity = this.db.appendActivity({
      type: 'agent',
      projectId: updated.projectId,
      agentId: updated.id,
      title: `Agent joined: ${updated.name}`,
      detail: `${updated.role} (${updated.adapterType} / ${updated.connectionMode})`,
      severity: 'info',
    });
    this.hub.emit('activity:append', activity);
    await this.broadcastOverview();
    return updated;
  }

  public updateAgent(id: string, patch: UpdateAgentInput): Agent | null {
    const existing = this.db.getAgent(id);
    if (!existing) return null;

    const nextAdapter = patch.adapterType ?? existing.adapterType;
    const nextConnectionMode =
      nextAdapter === 'simulated'
        ? 'simulated'
        : nextAdapter === 'antigravity'
          ? 'connected_real'
          : 'spawned_real';

    const updated = this.db.updateAgent(id, {
      ...patch,
      connectionMode: nextConnectionMode,
    });
    if (updated) {
      this.hub.emit('agent:update', updated);
      if (existing.projectId && existing.projectId !== updated.projectId) {
        const oldProj = this.db.getProject(existing.projectId);
        if (oldProj) this.hub.emit('project:update', oldProj);
      }
      if (updated.projectId) {
        const nextProj = this.db.getProject(updated.projectId);
        if (nextProj) this.hub.emit('project:update', nextProj);
      }
      void this.broadcastOverview();
    }
    return updated;
  }

  public async startAgent(id: string): Promise<Agent | null> {
    const agent = this.db.getAgent(id);
    if (!agent) return null;
    const adapter = this.adapters.get(agent.adapterType);
    const result = await adapter.startAgent(agent);
    const updated = this.db.updateAgent(id, {
      status: result.status,
      connectionMode: result.connectionMode,
      sessionId: result.sessionId ?? agent.sessionId,
      adapterInfo: result.adapterInfo,
      lastActivityAt: new Date().toISOString(),
    })!;
    const log = this.db.appendLog({
      agentId: id,
      level: result.status === 'offline' || result.status === 'error' ? 'warn' : 'system',
      message: `Start requested: ${result.adapterInfo}`,
    });
    this.hub.emit('log:append', log);
    this.hub.emit('agent:update', updated);
    await this.broadcastOverview();
    return updated;
  }

  public async stopAgent(id: string): Promise<Agent | null> {
    const agent = this.db.getAgent(id);
    if (!agent) return null;
    const adapter = this.adapters.get(agent.adapterType);
    await adapter.stopAgent(agent);

    if (agent.currentTaskId) {
      await this.tasks.stopTask(agent.currentTaskId);
    }

    const updated = this.db.updateAgent(id, {
      status: 'offline',
      currentTaskId: null,
      currentTaskTitle: null,
      taskStartedAt: null,
      lastActivityAt: new Date().toISOString(),
    })!;
    const log = this.db.appendLog({
      agentId: id,
      level: 'system',
      message: 'Agent stopped and set offline.',
    });
    this.hub.emit('log:append', log);
    this.hub.emit('agent:update', updated);
    await this.broadcastOverview();
    return updated;
  }

  public async deleteAgent(id: string): Promise<boolean> {
    const existing = this.db.getAgent(id);
    if (!existing) return false;
    await this.stopAgent(id);
    const deleted = this.db.deleteAgent(id);
    if (deleted) {
      this.hub.emit('agent:delete', { id });
      if (existing.projectId) {
        const proj = this.db.getProject(existing.projectId);
        if (proj) this.hub.emit('project:update', proj);
      }
      await this.broadcastOverview();
    }
    return deleted;
  }

  public async discoverAndSyncAntigravityAgents(): Promise<{
    adapters: AdapterDiscoveryResult[];
    importedAgents: Agent[];
    projectsSynced: number;
    projectsCreated: number;
  }> {
    const sync = await this.syncAntigravityProjectsAndAgents({ broadcastStateSync: true });
    const adapters = await this.discoverAdapters(true);
    return {
      adapters,
      importedAgents: sync.importedAgents,
      projectsSynced: sync.projectsSynced,
      projectsCreated: sync.projectsCreated,
    };
  }
}

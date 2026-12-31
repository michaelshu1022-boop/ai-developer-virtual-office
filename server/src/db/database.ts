import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type {
  ActivityEvent,
  AdapterType,
  Agent,
  AgentLog,
  AgentStatus,
  ConnectionMode,
  DispatchMode,
  GitCommit,
  GitFileChange,
  LogLevel,
  MeetingSession,
  OfficeSettings,
  ProgressStatus,
  Project,
  ProjectChecklistStats,
  ProjectSource,
  ProjectStage,
  ProjectTaskStats,
  Task,
  TaskMessage,
  TaskMessageRole,
  TaskPriority,
  TaskStatus,
} from '../../../shared/types.js';

const DEFAULT_SETTINGS: OfficeSettings = {
  scanRoots: [],
  antigravityApiUrl: null,
  defaultTaskTimeoutSeconds: 180,
  autoScanOnStartup: true,
};

export const AVATAR_PALETTE = [
  '#4F86F7',
  '#22C55E',
  '#F59E0B',
  '#EC4899',
  '#8B5CF6',
  '#06B6D4',
  '#F97316',
  '#14B8A6',
];

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeProjectPath(projectPath: string): string {
  const trimmed = projectPath.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return resolve(trimmed);
}

function computeHonestProgress(
  taskStats: ProjectTaskStats,
  checklistStats: ProjectChecklistStats | null
): { progressPercent: number | null; progressStatus: ProgressStatus } {
  const trackedTotal = taskStats.total;
  const trackedCompleted = taskStats.completed;
  const checklistTotal = checklistStats?.total ?? 0;
  const checklistCompleted = checklistStats?.completed ?? 0;

  const combinedTotal = trackedTotal + checklistTotal;
  if (combinedTotal <= 0) {
    return { progressPercent: null, progressStatus: 'unknown' };
  }

  const combinedCompleted = trackedCompleted + checklistCompleted;
  const pct = Math.max(0, Math.min(100, Math.round((combinedCompleted / combinedTotal) * 100)));
  return { progressPercent: pct, progressStatus: 'known' };
}

function deriveProjectStage(
  taskStats: ProjectTaskStats,
  progressPercent: number | null,
  currentStage?: ProjectStage
): ProjectStage {
  if (taskStats.inProgress > 0) return 'active';
  if (taskStats.failed > 0 && taskStats.inProgress === 0) return 'blocked';
  if (taskStats.review > 0) return 'review';
  if (progressPercent === 100 && (taskStats.total > 0 || currentStage === 'completed')) {
    return 'completed';
  }
  if (taskStats.pending > 0) return 'planning';
  if (currentStage && currentStage !== 'blocked' && currentStage !== 'active') {
    return currentStage;
  }
  return 'idle';
}

export function resolveServerPackageRoot(fromUrl: string = import.meta.url): string {
  let dir = dirname(fileURLToPath(fromUrl));
  for (let i = 0; i < 6; i++) {
    if (existsSync(resolve(dir, 'package.json'))) {
      return dir;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return resolve(dirname(fileURLToPath(fromUrl)), '..', '..');
}

export class OfficeDatabase {
  public readonly db: DatabaseSync;
  public readonly dbPath: string;

  constructor(dbPath?: string) {
    this.dbPath = dbPath ?? resolve(resolveServerPackageRoot(), 'data', 'office.db');
    if (this.dbPath !== ':memory:') {
      mkdirSync(dirname(this.dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(this.dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        tech_stack_json TEXT NOT NULL DEFAULT '[]',
        is_git_repo INTEGER NOT NULL DEFAULT 0,
        git_branch TEXT,
        git_remote TEXT,
        recent_commits_json TEXT NOT NULL DEFAULT '[]',
        file_changes_json TEXT NOT NULL DEFAULT '[]',
        readme_summary TEXT,
        checklist_stats_json TEXT,
        progress_percent INTEGER,
        progress_status TEXT NOT NULL DEFAULT 'unknown',
        stage TEXT NOT NULL DEFAULT 'idle',
        workstation_slot INTEGER NOT NULL DEFAULT 0,
        antigravity_project_id TEXT,
        source TEXT NOT NULL DEFAULT 'local',
        last_activity_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agents (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'waiting',
        connection_mode TEXT NOT NULL DEFAULT 'spawned_real',
        adapter_type TEXT NOT NULL DEFAULT 'cli',
        adapter_info TEXT,
        session_id TEXT,
        work_dir TEXT,
        current_task_id TEXT,
        current_task_title TEXT,
        task_started_at TEXT,
        last_activity_at TEXT NOT NULL,
        avatar_color TEXT NOT NULL DEFAULT '#4F86F7',
        parent_agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
        command_template TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
        parent_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        priority TEXT NOT NULL DEFAULT 'medium',
        requirements TEXT NOT NULL DEFAULT '',
        allow_modify_other_files INTEGER NOT NULL DEFAULT 0,
        command TEXT,
        dispatch_mode TEXT NOT NULL DEFAULT 'auto',
        model TEXT,
        external_session_id TEXT,
        result_summary TEXT,
        error_message TEXT,
        retry_count INTEGER NOT NULL DEFAULT 0,
        timeout_seconds INTEGER NOT NULL DEFAULT 180,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS agent_logs (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
        level TEXT NOT NULL DEFAULT 'info',
        message TEXT NOT NULL,
        timestamp TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_logs_agent_time ON agent_logs(agent_id, timestamp);
      CREATE INDEX IF NOT EXISTS idx_agent_logs_task_time ON agent_logs(task_id, timestamp);

      CREATE TABLE IF NOT EXISTS meetings (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        lead_agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        sub_agent_ids_json TEXT NOT NULL DEFAULT '[]',
        stage TEXT NOT NULL DEFAULT 'Kickoff',
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS activities (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        project_id TEXT,
        agent_id TEXT,
        task_id TEXT,
        title TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        severity TEXT NOT NULL DEFAULT 'info',
        timestamp TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_activities_time ON activities(timestamp DESC);

      CREATE TABLE IF NOT EXISTS task_messages (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        agent_id TEXT REFERENCES agents(id) ON DELETE SET NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        model TEXT,
        timestamp TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_task_messages_task_time ON task_messages(task_id, timestamp);
    `);

    this.ensureProjectColumns();
    this.ensureTaskColumns();

    const existingSettings = this.db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get('office_settings') as { value: string } | undefined;
    if (!existingSettings) {
      this.saveSettings(DEFAULT_SETTINGS);
    }
  }

  private ensureProjectColumns(): void {
    const cols = this.db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>;
    const names = new Set(cols.map((c) => c.name));
    if (!names.has('antigravity_project_id')) {
      this.db.exec('ALTER TABLE projects ADD COLUMN antigravity_project_id TEXT');
    }
    if (!names.has('source')) {
      this.db.exec("ALTER TABLE projects ADD COLUMN source TEXT NOT NULL DEFAULT 'local'");
    }
  }

  private ensureTaskColumns(): void {
    const cols = this.db.prepare('PRAGMA table_info(tasks)').all() as Array<{ name: string }>;
    const names = new Set(cols.map((c) => c.name));
    if (!names.has('dispatch_mode')) {
      this.db.exec("ALTER TABLE tasks ADD COLUMN dispatch_mode TEXT NOT NULL DEFAULT 'auto'");
    }
    if (!names.has('model')) {
      this.db.exec('ALTER TABLE tasks ADD COLUMN model TEXT');
    }
    if (!names.has('external_session_id')) {
      this.db.exec('ALTER TABLE tasks ADD COLUMN external_session_id TEXT');
    }
  }

  public close(): void {
    this.db.close();
  }

  // ---------------- SETTINGS ----------------

  public getSettings(): OfficeSettings {
    const row = this.db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get('office_settings') as { value: string } | undefined;
    if (!row) return { ...DEFAULT_SETTINGS };
    const parsed = safeJsonParse<Partial<OfficeSettings>>(row.value, {});
    return {
      scanRoots: Array.isArray(parsed.scanRoots) ? parsed.scanRoots : [],
      antigravityApiUrl:
        typeof parsed.antigravityApiUrl === 'string' && parsed.antigravityApiUrl.trim().length > 0
          ? parsed.antigravityApiUrl.trim()
          : null,
      defaultTaskTimeoutSeconds:
        typeof parsed.defaultTaskTimeoutSeconds === 'number' && parsed.defaultTaskTimeoutSeconds > 0
          ? parsed.defaultTaskTimeoutSeconds
          : DEFAULT_SETTINGS.defaultTaskTimeoutSeconds,
      autoScanOnStartup:
        typeof parsed.autoScanOnStartup === 'boolean'
          ? parsed.autoScanOnStartup
          : DEFAULT_SETTINGS.autoScanOnStartup,
    };
  }

  public saveSettings(settings: OfficeSettings): OfficeSettings {
    const normalized: OfficeSettings = {
      scanRoots: Array.from(new Set(settings.scanRoots.map((r) => resolve(r.trim())).filter(Boolean))),
      antigravityApiUrl: settings.antigravityApiUrl?.trim() || null,
      defaultTaskTimeoutSeconds: Math.max(10, Math.min(3600, Math.round(settings.defaultTaskTimeoutSeconds || 180))),
      autoScanOnStartup: Boolean(settings.autoScanOnStartup),
    };
    this.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .run('office_settings', JSON.stringify(normalized));
    return normalized;
  }

  // ---------------- PROJECTS ----------------

  private getTaskStatsForProject(projectId: string): ProjectTaskStats {
    const rows = this.db
      .prepare('SELECT status, COUNT(*) as cnt FROM tasks WHERE project_id = ? GROUP BY status')
      .all(projectId) as Array<{ status: TaskStatus; cnt: number }>;
    const stats: ProjectTaskStats = {
      total: 0,
      pending: 0,
      inProgress: 0,
      review: 0,
      completed: 0,
      failed: 0,
    };
    for (const row of rows) {
      const count = Number(row.cnt) || 0;
      stats.total += count;
      if (row.status === 'pending') stats.pending = count;
      else if (row.status === 'in_progress') stats.inProgress = count;
      else if (row.status === 'review') stats.review = count;
      else if (row.status === 'completed') stats.completed = count;
      else if (row.status === 'failed') stats.failed = count;
    }
    return stats;
  }

  private getAgentIdsForProject(projectId: string): string[] {
    const rows = this.db
      .prepare('SELECT id FROM agents WHERE project_id = ? ORDER BY created_at ASC')
      .all(projectId) as Array<{ id: string }>;
    return rows.map((r) => r.id);
  }

  private mapProjectRow(row: Record<string, unknown>): Project {
    const id = String(row.id);
    const taskStats = this.getTaskStatsForProject(id);
    const agentIds = this.getAgentIdsForProject(id);
    const checklistStats = safeJsonParse<ProjectChecklistStats | null>(
      row.checklist_stats_json as string | null,
      null
    );
    const { progressPercent, progressStatus } = computeHonestProgress(taskStats, checklistStats);
    const stage = deriveProjectStage(taskStats, progressPercent, row.stage as ProjectStage);

    return {
      id,
      name: String(row.name),
      path: String(row.path),
      description: String(row.description ?? ''),
      techStack: safeJsonParse<string[]>(row.tech_stack_json as string, []),
      isGitRepo: Boolean(row.is_git_repo),
      gitBranch: (row.git_branch as string | null) ?? null,
      gitRemote: (row.git_remote as string | null) ?? null,
      recentCommits: safeJsonParse<GitCommit[]>(row.recent_commits_json as string, []),
      fileChanges: safeJsonParse<GitFileChange[]>(row.file_changes_json as string, []),
      readmeSummary: (row.readme_summary as string | null) ?? null,
      checklistStats,
      taskStats,
      progressPercent,
      progressStatus,
      stage,
      agentIds,
      workstationSlot: Number(row.workstation_slot ?? 0),
      antigravityProjectId: (row.antigravity_project_id as string | null) ?? null,
      source: ((row.source as ProjectSource | null) ?? 'local'),
      lastActivityAt: String(row.last_activity_at),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public listProjects(): Project[] {
    const rows = this.db
      .prepare('SELECT * FROM projects ORDER BY workstation_slot ASC, created_at ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapProjectRow(r));
  }

  public getProject(id: string): Project | null {
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapProjectRow(row) : null;
  }

  public getProjectByPath(projectPath: string): Project | null {
    const normalized = normalizeProjectPath(projectPath);
    const row = this.db.prepare('SELECT * FROM projects WHERE path = ?').get(normalized) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapProjectRow(row) : null;
  }

  public getProjectByAntigravityId(antigravityProjectId: string): Project | null {
    const row = this.db
      .prepare('SELECT * FROM projects WHERE antigravity_project_id = ?')
      .get(antigravityProjectId) as Record<string, unknown> | undefined;
    return row ? this.mapProjectRow(row) : null;
  }

  public getNextWorkstationSlot(): number {
    const rows = this.db
      .prepare('SELECT workstation_slot FROM projects ORDER BY workstation_slot ASC')
      .all() as Array<{ workstation_slot: number }>;
    const used = new Set(rows.map((r) => Number(r.workstation_slot)));
    let slot = 0;
    while (used.has(slot)) slot++;
    return slot;
  }

  public upsertProject(input: {
    id?: string;
    name: string;
    path: string;
    description?: string;
    techStack?: string[];
    isGitRepo?: boolean;
    gitBranch?: string | null;
    gitRemote?: string | null;
    recentCommits?: GitCommit[];
    fileChanges?: GitFileChange[];
    readmeSummary?: string | null;
    checklistStats?: ProjectChecklistStats | null;
    stage?: ProjectStage;
    workstationSlot?: number;
    antigravityProjectId?: string | null;
    source?: ProjectSource;
    lastActivityAt?: string;
  }): { project: Project; created: boolean } {
    const normalizedPath = normalizeProjectPath(input.path);
    const existing =
      (input.antigravityProjectId
        ? this.getProjectByAntigravityId(input.antigravityProjectId)
        : null) ?? this.getProjectByPath(normalizedPath);
    const now = new Date().toISOString();

    if (existing) {
      const checklistStats =
        input.checklistStats !== undefined ? input.checklistStats : existing.checklistStats;
      const taskStats = this.getTaskStatsForProject(existing.id);
      const { progressPercent, progressStatus } = computeHonestProgress(taskStats, checklistStats);
      const stage = input.stage ?? deriveProjectStage(taskStats, progressPercent, existing.stage);
      const nextPath =
        existing.path.startsWith('antigravity://') && !normalizedPath.startsWith('antigravity://')
          ? normalizedPath
          : existing.path;
      const nextAgId =
        input.antigravityProjectId !== undefined
          ? input.antigravityProjectId
          : (existing.antigravityProjectId ?? null);
      const nextSource: ProjectSource =
        input.source ?? existing.source ?? (nextAgId ? 'antigravity' : 'local');

      this.db
        .prepare(
          `UPDATE projects SET
            name = ?,
            path = ?,
            description = ?,
            tech_stack_json = ?,
            is_git_repo = ?,
            git_branch = ?,
            git_remote = ?,
            recent_commits_json = ?,
            file_changes_json = ?,
            readme_summary = ?,
            checklist_stats_json = ?,
            progress_percent = ?,
            progress_status = ?,
            stage = ?,
            workstation_slot = ?,
            antigravity_project_id = ?,
            source = ?,
            last_activity_at = ?,
            updated_at = ?
          WHERE id = ?`
        )
        .run(
          input.name,
          nextPath,
          input.description ?? existing.description,
          JSON.stringify(input.techStack ?? existing.techStack),
          (input.isGitRepo ?? existing.isGitRepo) ? 1 : 0,
          input.gitBranch !== undefined ? input.gitBranch : existing.gitBranch,
          input.gitRemote !== undefined ? input.gitRemote : existing.gitRemote,
          JSON.stringify(input.recentCommits ?? existing.recentCommits),
          JSON.stringify(input.fileChanges ?? existing.fileChanges),
          input.readmeSummary !== undefined ? input.readmeSummary : existing.readmeSummary,
          checklistStats ? JSON.stringify(checklistStats) : null,
          progressPercent,
          progressStatus,
          stage,
          input.workstationSlot ?? existing.workstationSlot,
          nextAgId,
          nextSource,
          input.lastActivityAt ?? existing.lastActivityAt,
          now,
          existing.id
        );

      return { project: this.getProject(existing.id)!, created: false };
    }

    const id = input.id ?? `proj_${randomUUID().slice(0, 8)}`;
    const slot = input.workstationSlot ?? this.getNextWorkstationSlot();
    const emptyStats: ProjectTaskStats = {
      total: 0,
      pending: 0,
      inProgress: 0,
      review: 0,
      completed: 0,
      failed: 0,
    };
    const checklistStats = input.checklistStats ?? null;
    const { progressPercent, progressStatus } = computeHonestProgress(emptyStats, checklistStats);
    const stage = input.stage ?? deriveProjectStage(emptyStats, progressPercent, 'idle');
    const source: ProjectSource =
      input.source ?? (input.antigravityProjectId ? 'antigravity' : 'local');

    this.db
      .prepare(
        `INSERT INTO projects (
          id, name, path, description, tech_stack_json, is_git_repo, git_branch, git_remote,
          recent_commits_json, file_changes_json, readme_summary, checklist_stats_json,
          progress_percent, progress_status, stage, workstation_slot, antigravity_project_id, source,
          last_activity_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.name,
        normalizedPath,
        input.description ?? '',
        JSON.stringify(input.techStack ?? []),
        input.isGitRepo ? 1 : 0,
        input.gitBranch ?? null,
        input.gitRemote ?? null,
        JSON.stringify(input.recentCommits ?? []),
        JSON.stringify(input.fileChanges ?? []),
        input.readmeSummary ?? null,
        checklistStats ? JSON.stringify(checklistStats) : null,
        progressPercent,
        progressStatus,
        stage,
        slot,
        input.antigravityProjectId ?? null,
        source,
        input.lastActivityAt ?? now,
        now,
        now
      );

    return { project: this.getProject(id)!, created: true };
  }

  public updateProject(
    id: string,
    patch: Partial<{
      name: string;
      path: string;
      description: string;
      techStack: string[];
      stage: ProjectStage;
      workstationSlot: number;
      lastActivityAt: string;
    }>
  ): Project | null {
    const existing = this.getProject(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    const nextPath = patch.path ? normalizeProjectPath(patch.path) : existing.path;

    this.db
      .prepare(
        `UPDATE projects SET
          name = ?,
          path = ?,
          description = ?,
          tech_stack_json = ?,
          stage = ?,
          workstation_slot = ?,
          last_activity_at = ?,
          updated_at = ?
        WHERE id = ?`
      )
      .run(
        patch.name ?? existing.name,
        nextPath,
        patch.description ?? existing.description,
        JSON.stringify(patch.techStack ?? existing.techStack),
        patch.stage ?? existing.stage,
        patch.workstationSlot ?? existing.workstationSlot,
        patch.lastActivityAt ?? now,
        now,
        id
      );

    return this.recomputeProjectProgress(id);
  }

  public recomputeProjectProgress(projectId: string): Project | null {
    const existing = this.getProject(projectId);
    if (!existing) return null;
    const taskStats = this.getTaskStatsForProject(projectId);
    const { progressPercent, progressStatus } = computeHonestProgress(
      taskStats,
      existing.checklistStats
    );
    const stage = deriveProjectStage(taskStats, progressPercent, existing.stage);
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE projects SET
          progress_percent = ?,
          progress_status = ?,
          stage = ?,
          last_activity_at = ?,
          updated_at = ?
        WHERE id = ?`
      )
      .run(progressPercent, progressStatus, stage, now, now, projectId);

    return this.getProject(projectId);
  }

  public deleteProject(id: string): boolean {
    const result = this.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  // ---------------- AGENTS ----------------

  private mapAgentRow(row: Record<string, unknown>): Agent {
    return {
      id: String(row.id),
      name: String(row.name),
      role: String(row.role),
      projectId: (row.project_id as string | null) ?? null,
      status: row.status as AgentStatus,
      connectionMode: row.connection_mode as ConnectionMode,
      adapterType: row.adapter_type as AdapterType,
      adapterInfo: (row.adapter_info as string | null) ?? null,
      sessionId: (row.session_id as string | null) ?? null,
      workDir: (row.work_dir as string | null) ?? null,
      currentTaskId: (row.current_task_id as string | null) ?? null,
      currentTaskTitle: (row.current_task_title as string | null) ?? null,
      taskStartedAt: (row.task_started_at as string | null) ?? null,
      lastActivityAt: String(row.last_activity_at),
      avatarColor: String(row.avatar_color ?? AVATAR_PALETTE[0]),
      parentAgentId: (row.parent_agent_id as string | null) ?? null,
      commandTemplate: (row.command_template as string | null) ?? null,
      createdAt: String(row.created_at),
    };
  }

  public listAgents(): Agent[] {
    const rows = this.db.prepare('SELECT * FROM agents ORDER BY created_at ASC').all() as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => this.mapAgentRow(r));
  }

  public getAgent(id: string): Agent | null {
    const row = this.db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapAgentRow(row) : null;
  }

  public getAgentBySessionId(sessionId: string): Agent | null {
    const row = this.db.prepare('SELECT * FROM agents WHERE session_id = ?').get(sessionId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapAgentRow(row) : null;
  }

  public createAgent(input: {
    id?: string;
    name: string;
    role: string;
    projectId?: string | null;
    status?: AgentStatus;
    connectionMode?: ConnectionMode;
    adapterType?: AdapterType;
    adapterInfo?: string | null;
    sessionId?: string | null;
    workDir?: string | null;
    avatarColor?: string;
    parentAgentId?: string | null;
    commandTemplate?: string | null;
  }): Agent {
    const id = input.id ?? `agent_${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const countRow = this.db.prepare('SELECT COUNT(*) as cnt FROM agents').get() as { cnt: number };
    const color =
      input.avatarColor ?? AVATAR_PALETTE[Number(countRow.cnt) % AVATAR_PALETTE.length];

    const adapterType: AdapterType = input.adapterType ?? 'cli';
    const defaultMode: ConnectionMode =
      adapterType === 'simulated'
        ? 'simulated'
        : adapterType === 'antigravity'
          ? 'connected_real'
          : 'spawned_real';

    this.db
      .prepare(
        `INSERT INTO agents (
          id, name, role, project_id, status, connection_mode, adapter_type, adapter_info,
          session_id, work_dir, current_task_id, current_task_title, task_started_at,
          last_activity_at, avatar_color, parent_agent_id, command_template, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.name,
        input.role,
        input.projectId ?? null,
        input.status ?? 'waiting',
        input.connectionMode ?? defaultMode,
        adapterType,
        input.adapterInfo ?? null,
        input.sessionId ?? null,
        input.workDir ?? null,
        now,
        color,
        input.parentAgentId ?? null,
        input.commandTemplate ?? null,
        now
      );

    return this.getAgent(id)!;
  }

  public updateAgent(
    id: string,
    patch: Partial<{
      name: string;
      role: string;
      projectId: string | null;
      status: AgentStatus;
      connectionMode: ConnectionMode;
      adapterType: AdapterType;
      adapterInfo: string | null;
      sessionId: string | null;
      workDir: string | null;
      currentTaskId: string | null;
      currentTaskTitle: string | null;
      taskStartedAt: string | null;
      lastActivityAt: string;
      avatarColor: string;
      parentAgentId: string | null;
      commandTemplate: string | null;
    }>
  ): Agent | null {
    const existing = this.getAgent(id);
    if (!existing) return null;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE agents SET
          name = ?,
          role = ?,
          project_id = ?,
          status = ?,
          connection_mode = ?,
          adapter_type = ?,
          adapter_info = ?,
          session_id = ?,
          work_dir = ?,
          current_task_id = ?,
          current_task_title = ?,
          task_started_at = ?,
          last_activity_at = ?,
          avatar_color = ?,
          parent_agent_id = ?,
          command_template = ?
        WHERE id = ?`
      )
      .run(
        patch.name ?? existing.name,
        patch.role ?? existing.role,
        patch.projectId !== undefined ? patch.projectId : existing.projectId,
        patch.status ?? existing.status,
        patch.connectionMode ?? existing.connectionMode,
        patch.adapterType ?? existing.adapterType,
        patch.adapterInfo !== undefined ? patch.adapterInfo : existing.adapterInfo,
        patch.sessionId !== undefined ? patch.sessionId : existing.sessionId,
        patch.workDir !== undefined ? patch.workDir : existing.workDir,
        patch.currentTaskId !== undefined ? patch.currentTaskId : existing.currentTaskId,
        patch.currentTaskTitle !== undefined ? patch.currentTaskTitle : existing.currentTaskTitle,
        patch.taskStartedAt !== undefined ? patch.taskStartedAt : existing.taskStartedAt,
        patch.lastActivityAt ?? now,
        patch.avatarColor ?? existing.avatarColor,
        patch.parentAgentId !== undefined ? patch.parentAgentId : existing.parentAgentId,
        patch.commandTemplate !== undefined ? patch.commandTemplate : existing.commandTemplate,
        id
      );

    return this.getAgent(id);
  }

  public deleteAgent(id: string): boolean {
    const result = this.db.prepare('DELETE FROM agents WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  // ---------------- TASKS ----------------

  private mapTaskRow(row: Record<string, unknown>): Task {
    return {
      id: String(row.id),
      title: String(row.title),
      description: String(row.description ?? ''),
      projectId: String(row.project_id),
      agentId: (row.agent_id as string | null) ?? null,
      parentTaskId: (row.parent_task_id as string | null) ?? null,
      status: row.status as TaskStatus,
      priority: row.priority as TaskPriority,
      requirements: String(row.requirements ?? ''),
      allowModifyOtherFiles: Boolean(row.allow_modify_other_files),
      command: (row.command as string | null) ?? null,
      dispatchMode: ((row.dispatch_mode as DispatchMode | null) ?? 'auto'),
      model: (row.model as string | null) ?? null,
      externalSessionId: (row.external_session_id as string | null) ?? null,
      resultSummary: (row.result_summary as string | null) ?? null,
      errorMessage: (row.error_message as string | null) ?? null,
      retryCount: Number(row.retry_count ?? 0),
      timeoutSeconds: Number(row.timeout_seconds ?? 180),
      createdAt: String(row.created_at),
      startedAt: (row.started_at as string | null) ?? null,
      completedAt: (row.completed_at as string | null) ?? null,
    };
  }

  public listTasks(filters?: { projectId?: string; agentId?: string; status?: TaskStatus }): Task[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filters?.projectId) {
      clauses.push('project_id = ?');
      params.push(filters.projectId);
    }
    if (filters?.agentId) {
      clauses.push('agent_id = ?');
      params.push(filters.agentId);
    }
    if (filters?.status) {
      clauses.push('status = ?');
      params.push(filters.status);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM tasks ${where} ORDER BY created_at DESC, rowid DESC`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapTaskRow(r));
  }

  public listInboxTasks(): Task[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM tasks
         WHERE dispatch_mode = 'current_session_inbox'
           AND status IN ('pending', 'in_progress')
         ORDER BY created_at DESC, rowid DESC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapTaskRow(r));
  }

  public listPendingInboxItems(): Task[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT t.* FROM tasks t
         WHERE (t.dispatch_mode = 'current_session_inbox' AND t.status IN ('pending', 'in_progress'))
            OR EXISTS (
              SELECT 1 FROM task_messages m
              WHERE m.task_id = t.id
                AND m.role = 'user'
                AND m.rowid = (
                  SELECT MAX(m2.rowid) FROM task_messages m2
                  WHERE m2.task_id = t.id AND m2.role IN ('user', 'assistant')
                )
                AND t.dispatch_mode = 'current_session_inbox'
            )
         ORDER BY t.created_at DESC, t.rowid DESC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapTaskRow(r));
  }

  public getTask(id: string): Task | null {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapTaskRow(row) : null;
  }

  public getSubTasks(parentTaskId: string): Task[] {
    const rows = this.db
      .prepare('SELECT * FROM tasks WHERE parent_task_id = ? ORDER BY created_at ASC')
      .all(parentTaskId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapTaskRow(r));
  }

  public createTask(input: {
    id?: string;
    title: string;
    description?: string;
    projectId: string;
    agentId?: string | null;
    parentTaskId?: string | null;
    status?: TaskStatus;
    priority?: TaskPriority;
    requirements?: string;
    allowModifyOtherFiles?: boolean;
    command?: string | null;
    dispatchMode?: DispatchMode;
    model?: string | null;
    externalSessionId?: string | null;
    timeoutSeconds?: number;
  }): Task {
    const id = input.id ?? `task_${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const settings = this.getSettings();

    this.db
      .prepare(
        `INSERT INTO tasks (
          id, title, description, project_id, agent_id, parent_task_id, status, priority,
          requirements, allow_modify_other_files, command, dispatch_mode, model, external_session_id,
          result_summary, error_message, retry_count, timeout_seconds, created_at, started_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0, ?, ?, NULL, NULL)`
      )
      .run(
        id,
        input.title,
        input.description ?? '',
        input.projectId,
        input.agentId ?? null,
        input.parentTaskId ?? null,
        input.status ?? 'pending',
        input.priority ?? 'medium',
        input.requirements ?? '',
        input.allowModifyOtherFiles ? 1 : 0,
        input.command ?? null,
        input.dispatchMode ?? 'auto',
        input.model?.trim() || null,
        input.externalSessionId ?? null,
        input.timeoutSeconds ?? settings.defaultTaskTimeoutSeconds,
        now
      );

    this.recomputeProjectProgress(input.projectId);
    return this.getTask(id)!;
  }

  public updateTask(
    id: string,
    patch: Partial<{
      title: string;
      description: string;
      agentId: string | null;
      status: TaskStatus;
      priority: TaskPriority;
      requirements: string;
      allowModifyOtherFiles: boolean;
      command: string | null;
      dispatchMode: DispatchMode;
      model: string | null;
      externalSessionId: string | null;
      resultSummary: string | null;
      errorMessage: string | null;
      retryCount: number;
      timeoutSeconds: number;
      startedAt: string | null;
      completedAt: string | null;
    }>
  ): Task | null {
    const existing = this.getTask(id);
    if (!existing) return null;

    this.db
      .prepare(
        `UPDATE tasks SET
          title = ?,
          description = ?,
          agent_id = ?,
          status = ?,
          priority = ?,
          requirements = ?,
          allow_modify_other_files = ?,
          command = ?,
          dispatch_mode = ?,
          model = ?,
          external_session_id = ?,
          result_summary = ?,
          error_message = ?,
          retry_count = ?,
          timeout_seconds = ?,
          started_at = ?,
          completed_at = ?
        WHERE id = ?`
      )
      .run(
        patch.title ?? existing.title,
        patch.description ?? existing.description,
        patch.agentId !== undefined ? patch.agentId : existing.agentId,
        patch.status ?? existing.status,
        patch.priority ?? existing.priority,
        patch.requirements ?? existing.requirements,
        (patch.allowModifyOtherFiles ?? existing.allowModifyOtherFiles) ? 1 : 0,
        patch.command !== undefined ? patch.command : existing.command,
        patch.dispatchMode ?? existing.dispatchMode ?? 'auto',
        patch.model !== undefined ? (patch.model?.trim() || null) : (existing.model ?? null),
        patch.externalSessionId !== undefined
          ? patch.externalSessionId
          : (existing.externalSessionId ?? null),
        patch.resultSummary !== undefined ? patch.resultSummary : existing.resultSummary,
        patch.errorMessage !== undefined ? patch.errorMessage : existing.errorMessage,
        patch.retryCount ?? existing.retryCount,
        patch.timeoutSeconds ?? existing.timeoutSeconds,
        patch.startedAt !== undefined ? patch.startedAt : existing.startedAt,
        patch.completedAt !== undefined ? patch.completedAt : existing.completedAt,
        id
      );

    this.recomputeProjectProgress(existing.projectId);
    return this.getTask(id);
  }

  public deleteTask(id: string): { deleted: boolean; projectId?: string } {
    const existing = this.getTask(id);
    if (!existing) return { deleted: false };
    const result = this.db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    if (Number(result.changes) > 0) {
      this.recomputeProjectProgress(existing.projectId);
      return { deleted: true, projectId: existing.projectId };
    }
    return { deleted: false };
  }

  // ---------------- LOGS ----------------

  public appendLog(input: {
    agentId: string;
    taskId?: string | null;
    level: LogLevel;
    message: string;
    timestamp?: string;
  }): AgentLog {
    const id = `log_${randomUUID().slice(0, 10)}`;
    const timestamp = input.timestamp ?? new Date().toISOString();
    const message = input.message.slice(0, 8000);

    this.db
      .prepare(
        `INSERT INTO agent_logs (id, agent_id, task_id, level, message, timestamp)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.agentId, input.taskId ?? null, input.level, message, timestamp);

    return {
      id,
      agentId: input.agentId,
      taskId: input.taskId ?? null,
      level: input.level,
      message,
      timestamp,
    };
  }

  public listAgentLogs(agentId: string, limit = 200, taskId?: string): AgentLog[] {
    const safeLimit = Math.max(1, Math.min(1000, limit));
    const rows = taskId
      ? (this.db
          .prepare(
            `SELECT * FROM (
               SELECT * FROM agent_logs WHERE agent_id = ? AND task_id = ?
               ORDER BY timestamp DESC LIMIT ?
             ) ORDER BY timestamp ASC`
          )
          .all(agentId, taskId, safeLimit) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(
            `SELECT * FROM (
               SELECT * FROM agent_logs WHERE agent_id = ?
               ORDER BY timestamp DESC LIMIT ?
             ) ORDER BY timestamp ASC`
          )
          .all(agentId, safeLimit) as Array<Record<string, unknown>>);

    return rows.map((row) => ({
      id: String(row.id),
      agentId: String(row.agent_id),
      taskId: (row.task_id as string | null) ?? null,
      level: row.level as LogLevel,
      message: String(row.message),
      timestamp: String(row.timestamp),
    }));
  }

  // ---------------- MEETINGS ----------------

  private mapMeetingRow(row: Record<string, unknown>): MeetingSession {
    return {
      id: String(row.id),
      title: String(row.title),
      projectId: (row.project_id as string | null) ?? null,
      taskId: String(row.task_id),
      leadAgentId: String(row.lead_agent_id),
      subAgentIds: safeJsonParse<string[]>(row.sub_agent_ids_json as string, []),
      stage: String(row.stage),
      active: Boolean(row.active),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public listMeetings(activeOnly = false): MeetingSession[] {
    const sql = activeOnly
      ? 'SELECT * FROM meetings WHERE active = 1 ORDER BY updated_at DESC'
      : 'SELECT * FROM meetings ORDER BY active DESC, updated_at DESC LIMIT 50';
    const rows = this.db.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapMeetingRow(r));
  }

  public getMeeting(id: string): MeetingSession | null {
    const row = this.db.prepare('SELECT * FROM meetings WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapMeetingRow(row) : null;
  }

  public getMeetingByTaskId(taskId: string): MeetingSession | null {
    const row = this.db.prepare('SELECT * FROM meetings WHERE task_id = ?').get(taskId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapMeetingRow(row) : null;
  }

  public upsertMeeting(input: {
    taskId: string;
    title: string;
    projectId?: string | null;
    leadAgentId: string;
    subAgentIds: string[];
    stage: string;
    active: boolean;
  }): MeetingSession {
    const existing = this.getMeetingByTaskId(input.taskId);
    const now = new Date().toISOString();
    const uniqueSubs = Array.from(new Set(input.subAgentIds.filter((id) => id !== input.leadAgentId)));

    if (existing) {
      this.db
        .prepare(
          `UPDATE meetings SET
            title = ?,
            lead_agent_id = ?,
            sub_agent_ids_json = ?,
            stage = ?,
            active = ?,
            updated_at = ?
          WHERE id = ?`
        )
        .run(
          input.title,
          input.leadAgentId,
          JSON.stringify(uniqueSubs),
          input.stage,
          input.active ? 1 : 0,
          now,
          existing.id
        );
      return this.getMeeting(existing.id)!;
    }

    const id = `meet_${randomUUID().slice(0, 8)}`;
    this.db
      .prepare(
        `INSERT INTO meetings (
          id, title, project_id, task_id, lead_agent_id, sub_agent_ids_json, stage, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.title,
        input.projectId ?? null,
        input.taskId,
        input.leadAgentId,
        JSON.stringify(uniqueSubs),
        input.stage,
        input.active ? 1 : 0,
        now,
        now
      );

    return this.getMeeting(id)!;
  }

  public endMeeting(id: string): MeetingSession | null {
    const existing = this.getMeeting(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE meetings SET active = 0, stage = ?, updated_at = ? WHERE id = ?')
      .run('Completed', now, id);
    return this.getMeeting(id);
  }

  // ---------------- ACTIVITIES ----------------

  public appendActivity(input: {
    type: ActivityEvent['type'];
    projectId?: string | null;
    agentId?: string | null;
    taskId?: string | null;
    title: string;
    detail?: string;
    severity?: ActivityEvent['severity'];
  }): ActivityEvent {
    const id = `act_${randomUUID().slice(0, 10)}`;
    const timestamp = new Date().toISOString();
    const severity = input.severity ?? 'info';
    const detail = input.detail ?? '';

    this.db
      .prepare(
        `INSERT INTO activities (id, type, project_id, agent_id, task_id, title, detail, severity, timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.type,
        input.projectId ?? null,
        input.agentId ?? null,
        input.taskId ?? null,
        input.title,
        detail,
        severity,
        timestamp
      );

    return {
      id,
      type: input.type,
      projectId: input.projectId ?? null,
      agentId: input.agentId ?? null,
      taskId: input.taskId ?? null,
      title: input.title,
      detail,
      severity,
      timestamp,
    };
  }

  public listActivities(limit = 60, projectId?: string): ActivityEvent[] {
    const safeLimit = Math.max(1, Math.min(300, limit));
    const rows = projectId
      ? (this.db
          .prepare('SELECT * FROM activities WHERE project_id = ? ORDER BY timestamp DESC LIMIT ?')
          .all(projectId, safeLimit) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM activities ORDER BY timestamp DESC LIMIT ?')
          .all(safeLimit) as Array<Record<string, unknown>>);

    return rows.map((row) => ({
      id: String(row.id),
      type: row.type as ActivityEvent['type'],
      projectId: (row.project_id as string | null) ?? null,
      agentId: (row.agent_id as string | null) ?? null,
      taskId: (row.task_id as string | null) ?? null,
      title: String(row.title),
      detail: String(row.detail ?? ''),
      severity: row.severity as ActivityEvent['severity'],
      timestamp: String(row.timestamp),
    }));
  }

  // ---------------- TASK MESSAGES ----------------

  public appendTaskMessage(input: {
    taskId: string;
    projectId: string;
    agentId?: string | null;
    role: TaskMessageRole;
    content: string;
    model?: string | null;
    timestamp?: string;
  }): TaskMessage {
    const id = `msg_${randomUUID().slice(0, 10)}`;
    const timestamp = input.timestamp ?? new Date().toISOString();
    const content = input.content.slice(0, 32000);
    const model = input.model?.trim() || null;

    this.db
      .prepare(
        `INSERT INTO task_messages (id, task_id, project_id, agent_id, role, content, model, timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.taskId, input.projectId, input.agentId ?? null, input.role, content, model, timestamp);

    return {
      id,
      taskId: input.taskId,
      projectId: input.projectId,
      agentId: input.agentId ?? null,
      role: input.role,
      content,
      model,
      timestamp,
    };
  }

  public listTaskMessages(taskId: string, limit = 200): TaskMessage[] {
    const safeLimit = Math.max(1, Math.min(500, limit));
    const rows = this.db
      .prepare(
        `SELECT * FROM (
           SELECT rowid AS _rowid, * FROM task_messages WHERE task_id = ?
           ORDER BY timestamp DESC, rowid DESC LIMIT ?
         ) ORDER BY timestamp ASC, _rowid ASC`
      )
      .all(taskId, safeLimit) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: String(row.id),
      taskId: String(row.task_id),
      projectId: String(row.project_id),
      agentId: (row.agent_id as string | null) ?? null,
      role: row.role as TaskMessageRole,
      content: String(row.content),
      model: (row.model as string | null) ?? null,
      timestamp: String(row.timestamp),
    }));
  }
}

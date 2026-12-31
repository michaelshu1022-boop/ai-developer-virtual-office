export type AgentStatus =
  | 'working'
  | 'thinking'
  | 'waiting'
  | 'completed'
  | 'error'
  | 'offline';

export type ConnectionMode = 'connected_real' | 'spawned_real' | 'simulated';

export type AdapterType = 'antigravity' | 'cli' | 'simulated';

export type TaskStatus =
  | 'pending'
  | 'in_progress'
  | 'review'
  | 'completed'
  | 'failed';

export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export type DispatchMode = 'auto' | 'antigravity_session' | 'current_session_inbox' | 'cli';

export type LogLevel = 'info' | 'stdout' | 'stderr' | 'warn' | 'error' | 'system';

export type ProgressStatus = 'known' | 'unknown';

export type ProjectStage =
  | 'planning'
  | 'active'
  | 'review'
  | 'completed'
  | 'idle'
  | 'blocked';

export interface GitCommit {
  hash: string;
  shortHash: string;
  message: string;
  author: string;
  date: string;
}

export interface GitFileChange {
  path: string;
  status: string;
  staged: boolean;
}

export interface ProjectChecklistStats {
  sourceFile: string | null;
  total: number;
  completed: number;
}

export interface ProjectTaskStats {
  total: number;
  pending: number;
  inProgress: number;
  review: number;
  completed: number;
  failed: number;
}

export type ProjectSource = 'local' | 'antigravity' | 'manual';

export interface Project {
  id: string;
  name: string;
  path: string;
  description: string;
  techStack: string[];
  isGitRepo: boolean;
  gitBranch: string | null;
  gitRemote: string | null;
  recentCommits: GitCommit[];
  fileChanges: GitFileChange[];
  readmeSummary: string | null;
  checklistStats: ProjectChecklistStats | null;
  taskStats: ProjectTaskStats;
  progressPercent: number | null;
  progressStatus: ProgressStatus;
  stage: ProjectStage;
  agentIds: string[];
  workstationSlot: number;
  antigravityProjectId?: string | null;
  source?: ProjectSource;
  lastActivityAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface Agent {
  id: string;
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
  createdAt: string;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  projectId: string;
  agentId: string | null;
  parentTaskId: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  requirements: string;
  allowModifyOtherFiles: boolean;
  command: string | null;
  dispatchMode?: DispatchMode;
  model?: string | null;
  externalSessionId?: string | null;
  resultSummary: string | null;
  errorMessage: string | null;
  retryCount: number;
  timeoutSeconds: number;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface AgentLog {
  id: string;
  agentId: string;
  taskId: string | null;
  level: LogLevel;
  message: string;
  timestamp: string;
}

export type TaskMessageRole = 'user' | 'assistant' | 'system';

export interface TaskMessage {
  id: string;
  taskId: string;
  projectId: string;
  agentId: string | null;
  role: TaskMessageRole;
  content: string;
  model: string | null;
  timestamp: string;
}

export interface MeetingSession {
  id: string;
  title: string;
  projectId: string | null;
  taskId: string;
  leadAgentId: string;
  subAgentIds: string[];
  stage: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ActivityEvent {
  id: string;
  type: 'project' | 'agent' | 'task' | 'meeting' | 'system';
  projectId: string | null;
  agentId: string | null;
  taskId: string | null;
  title: string;
  detail: string;
  severity: 'info' | 'success' | 'warning' | 'error';
  timestamp: string;
}

export interface OfficeSettings {
  scanRoots: string[];
  antigravityApiUrl: string | null;
  defaultTaskTimeoutSeconds: number;
  autoScanOnStartup: boolean;
}

export interface DiscoveredSessionInfo {
  sessionId: string;
  title: string;
  status: AgentStatus;
  projectId?: string | null;
  summary?: string | null;
  runState?: string | null;
  workDir?: string | null;
  lastActivityAt?: string;
}

export interface DiscoveredAntigravityProject {
  antigravityProjectId: string;
  name: string;
  description: string;
  resolvedLocalPath: string | null;
  sessions: DiscoveredSessionInfo[];
  lastActivityAt: string;
}

export interface AdapterDiscoveryResult {
  adapterType: AdapterType;
  available: boolean;
  connectionMode: ConnectionMode;
  detail: string;
  discoveredSessions: DiscoveredSessionInfo[];
  discoveredProjects?: DiscoveredAntigravityProject[];
}

export interface OfficeAlert {
  id: string;
  severity: 'warning' | 'error';
  title: string;
  message: string;
  projectId?: string | null;
  agentId?: string | null;
  taskId?: string | null;
  timestamp: string;
}

export interface OfficeOverview {
  totalProjects: number;
  activeProjects: number;
  totalAgents: number;
  onlineAgents: number;
  workingAgents: number;
  errorAgents: number;
  tasksByStatus: Record<TaskStatus, number>;
  activeMeetings: number;
  adapters: AdapterDiscoveryResult[];
  alerts: OfficeAlert[];
}

export interface OfficeStateSnapshot {
  settings: OfficeSettings;
  projects: Project[];
  agents: Agent[];
  tasks: Task[];
  meetings: MeetingSession[];
  activities: ActivityEvent[];
  overview: OfficeOverview;
  serverTime: string;
}

export interface NotificationPayload {
  id: string;
  severity: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message: string;
  projectId?: string | null;
  agentId?: string | null;
  taskId?: string | null;
  timestamp: string;
}

export type WsEvent =
  | { type: 'state:sync'; payload: OfficeStateSnapshot; timestamp: string }
  | { type: 'project:update'; payload: Project; timestamp: string }
  | { type: 'project:delete'; payload: { id: string }; timestamp: string }
  | { type: 'agent:update'; payload: Agent; timestamp: string }
  | { type: 'agent:delete'; payload: { id: string }; timestamp: string }
  | { type: 'task:update'; payload: Task; timestamp: string }
  | { type: 'task:delete'; payload: { id: string }; timestamp: string }
  | { type: 'log:append'; payload: AgentLog; timestamp: string }
  | { type: 'chat:message'; payload: TaskMessage; timestamp: string }
  | { type: 'meeting:update'; payload: MeetingSession; timestamp: string }
  | { type: 'activity:append'; payload: ActivityEvent; timestamp: string }
  | { type: 'overview:update'; payload: OfficeOverview; timestamp: string }
  | { type: 'settings:update'; payload: OfficeSettings; timestamp: string }
  | { type: 'notification'; payload: NotificationPayload; timestamp: string }
  | { type: 'pong'; payload: { serverTime: string }; timestamp: string };

// REST API DTOs
export interface CreateProjectInput {
  name: string;
  path: string;
  description?: string;
  techStack?: string[];
  workstationSlot?: number;
}

export interface UpdateProjectInput {
  name?: string;
  path?: string;
  description?: string;
  techStack?: string[];
  stage?: ProjectStage;
  workstationSlot?: number;
}

export interface CreateAgentInput {
  name: string;
  role: string;
  projectId?: string | null;
  adapterType?: AdapterType;
  workDir?: string | null;
  avatarColor?: string;
  parentAgentId?: string | null;
  commandTemplate?: string | null;
  sessionId?: string | null;
}

export interface UpdateAgentInput {
  name?: string;
  role?: string;
  projectId?: string | null;
  adapterType?: AdapterType;
  workDir?: string | null;
  avatarColor?: string;
  parentAgentId?: string | null;
  commandTemplate?: string | null;
}

export interface SubTaskInput {
  title: string;
  description?: string;
  agentId: string;
  command?: string | null;
  requirements?: string;
}

export interface CreateTaskInput {
  title: string;
  description?: string;
  projectId: string;
  agentId?: string | null;
  parentTaskId?: string | null;
  priority?: TaskPriority;
  requirements?: string;
  allowModifyOtherFiles?: boolean;
  command?: string | null;
  dispatchMode?: DispatchMode;
  model?: string | null;
  timeoutSeconds?: number;
  dispatchImmediately?: boolean;
  subTasks?: SubTaskInput[];
}

export interface UpdateSettingsInput {
  scanRoots?: string[];
  antigravityApiUrl?: string | null;
  defaultTaskTimeoutSeconds?: number;
  autoScanOnStartup?: boolean;
}

export interface ModelOption {
  id: string;
  label: string;
  tier: 'auto' | 'pro' | 'flash' | 'flash_lite' | 'custom';
  provider: 'antigravity';
  available: boolean;
}

export interface ModelsResponse {
  antigravityAvailable: boolean;
  models: ModelOption[];
  logLocations: {
    dbPath: string;
    devLogPath: string;
  };
}

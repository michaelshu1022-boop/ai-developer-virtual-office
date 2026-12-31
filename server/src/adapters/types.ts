import type {
  AdapterDiscoveryResult,
  AdapterType,
  Agent,
  AgentLog,
  AgentStatus,
  ConnectionMode,
  Task,
} from '../../../shared/types.js';

export type LogListener = (log: Omit<AgentLog, 'id'>) => void;

export interface AdapterTaskContext {
  agent: Agent;
  task: Task;
  workDir: string;
  antigravityProjectId?: string | null;
  timeoutSeconds: number;
  onLog: (level: AgentLog['level'], message: string) => void;
  onStatus: (status: AgentStatus) => void;
  onSessionCreated?: (sessionId: string) => void;
}

export interface AdapterTaskResult {
  success: boolean;
  summary: string;
  assistantReply?: string;
  errorMessage?: string;
  sessionId?: string | null;
  cancelled?: boolean;
}

export interface AgentAdapter {
  readonly adapterType: AdapterType;
  discover(): Promise<AdapterDiscoveryResult>;
  startAgent(agent: Agent): Promise<{
    status: AgentStatus;
    connectionMode: ConnectionMode;
    sessionId?: string | null;
    adapterInfo: string;
  }>;
  stopAgent(agent: Agent): Promise<void>;
  dispatchTask(ctx: AdapterTaskContext): Promise<AdapterTaskResult>;
  pauseOrStopTask(taskId: string): Promise<boolean>;
  getStatus(agent: Agent): Promise<{
    status: AgentStatus;
    connectionMode: ConnectionMode;
    detail: string;
  }>;
  streamLogs(agentId: string, listener: LogListener): () => void;
}

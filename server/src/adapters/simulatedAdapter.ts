import type {
  AdapterDiscoveryResult,
  Agent,
  AgentLog,
  AgentStatus,
  ConnectionMode,
} from '../../../shared/types.js';
import type {
  AdapterTaskContext,
  AdapterTaskResult,
  AgentAdapter,
  LogListener,
} from './types.js';

export class SimulatedAdapter implements AgentAdapter {
  public readonly adapterType = 'simulated' as const;
  private readonly controllers = new Map<string, { controller: AbortController; agentId: string }>();
  private readonly listeners = new Map<string, Set<LogListener>>();

  private emitLog(
    agentId: string,
    taskId: string | null,
    level: AgentLog['level'],
    message: string,
    onLog?: (level: AgentLog['level'], message: string) => void
  ): void {
    onLog?.(level, message);
    const subs = this.listeners.get(agentId);
    if (subs) {
      const payload: Omit<AgentLog, 'id'> = {
        agentId,
        taskId,
        level,
        message,
        timestamp: new Date().toISOString(),
      };
      for (const listener of subs) {
        try {
          listener(payload);
        } catch {
          // ignore
        }
      }
    }
  }

  public async discover(): Promise<AdapterDiscoveryResult> {
    return {
      adapterType: 'simulated',
      available: true,
      connectionMode: 'simulated',
      detail: 'Explicitly labeled sandbox simulation adapter (never claims real Antigravity connection)',
      discoveredSessions: [],
    };
  }

  public async startAgent(agent: Agent): Promise<{
    status: AgentStatus;
    connectionMode: ConnectionMode;
    sessionId?: string | null;
    adapterInfo: string;
  }> {
    return {
      status: 'waiting',
      connectionMode: 'simulated',
      sessionId: agent.sessionId ?? `sim-${agent.id}`,
      adapterInfo: 'Simulated sandbox agent (explicitly marked simulated)',
    };
  }

  public async stopAgent(agent: Agent): Promise<void> {
    for (const [taskId, entry] of this.controllers.entries()) {
      if (entry.agentId === agent.id) {
        await this.pauseOrStopTask(taskId);
      }
    }
  }

  public async getStatus(agent: Agent): Promise<{
    status: AgentStatus;
    connectionMode: ConnectionMode;
    detail: string;
  }> {
    const running = Array.from(this.controllers.values()).some((c) => c.agentId === agent.id);
    return {
      status: running ? 'working' : agent.status === 'offline' ? 'offline' : 'waiting',
      connectionMode: 'simulated',
      detail: running ? 'Running simulated sandbox step' : 'Simulated sandbox idle',
    };
  }

  public streamLogs(agentId: string, listener: LogListener): () => void {
    let set = this.listeners.get(agentId);
    if (!set) {
      set = new Set();
      this.listeners.set(agentId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }

  public async pauseOrStopTask(taskId: string): Promise<boolean> {
    const entry = this.controllers.get(taskId);
    if (!entry) return false;
    entry.controller.abort();
    this.controllers.delete(taskId);
    return true;
  }

  private wait(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new Error('Aborted'));
        return;
      }
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        reject(new Error('Aborted'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  public async dispatchTask(ctx: AdapterTaskContext): Promise<AdapterTaskResult> {
    const controller = new AbortController();
    this.controllers.set(ctx.task.id, { controller, agentId: ctx.agent.id });

    try {
      ctx.onStatus('thinking');
      this.emitLog(
        ctx.agent.id,
        ctx.task.id,
        'system',
        `[Simulated] Planning task "${ctx.task.title}" in ${ctx.workDir}`,
        ctx.onLog
      );
      await this.wait(600, controller.signal);

      ctx.onStatus('working');
      this.emitLog(
        ctx.agent.id,
        ctx.task.id,
        'info',
        `[Simulated] Reviewing requirements: ${ctx.task.requirements || 'Standard workflow'}`,
        ctx.onLog
      );
      await this.wait(800, controller.signal);

      this.emitLog(
        ctx.agent.id,
        ctx.task.id,
        'stdout',
        `[Simulated] Completed sandbox walkthrough for "${ctx.task.title}".`,
        ctx.onLog
      );
      return {
        success: true,
        summary: `[Simulated] Completed sandbox execution for "${ctx.task.title}"`,
      };
    } catch {
      this.emitLog(ctx.agent.id, ctx.task.id, 'warn', '[Simulated] Task cancelled.', ctx.onLog);
      return {
        success: false,
        summary: '',
        errorMessage: 'Simulated task cancelled',
        cancelled: true,
      };
    } finally {
      this.controllers.delete(ctx.task.id);
    }
  }
}

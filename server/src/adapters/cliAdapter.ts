import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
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

interface RunningTaskHandle {
  child: ChildProcess;
  agentId: string;
  cancelled: boolean;
  timedOut: boolean;
  timer: NodeJS.Timeout;
}

function shellEscape(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export class CliAdapter implements AgentAdapter {
  public readonly adapterType = 'cli' as const;
  private readonly runningTasks = new Map<string, RunningTaskHandle>();
  private readonly listeners = new Map<string, Set<LogListener>>();

  private emitLog(
    agentId: string,
    taskId: string | null,
    level: AgentLog['level'],
    message: string,
    onLog?: (level: AgentLog['level'], message: string) => void
  ): void {
    const cleaned = message.replace(/\r$/, '');
    if (!cleaned.trim()) return;
    onLog?.(level, cleaned);
    const subs = this.listeners.get(agentId);
    if (subs) {
      const payload: Omit<AgentLog, 'id'> = {
        agentId,
        taskId,
        level,
        message: cleaned,
        timestamp: new Date().toISOString(),
      };
      for (const listener of subs) {
        try {
          listener(payload);
        } catch {
          // ignore listener errors
        }
      }
    }
  }

  public async discover(): Promise<AdapterDiscoveryResult> {
    return {
      adapterType: 'cli',
      available: true,
      connectionMode: 'spawned_real',
      detail: `Local CLI process runner ready (${process.platform}, shell: ${process.env.SHELL || '/bin/zsh'})`,
      discoveredSessions: [],
    };
  }

  public async startAgent(agent: Agent): Promise<{
    status: AgentStatus;
    connectionMode: ConnectionMode;
    sessionId?: string | null;
    adapterInfo: string;
  }> {
    const workDir = agent.workDir ? resolve(agent.workDir) : process.cwd();
    const exists = existsSync(workDir);
    return {
      status: exists ? 'waiting' : 'error',
      connectionMode: 'spawned_real',
      sessionId: agent.sessionId ?? `cli-${agent.id}`,
      adapterInfo: exists
        ? `Local CLI runner ready in ${workDir}`
        : `Working directory not found: ${workDir}`,
    };
  }

  public async stopAgent(agent: Agent): Promise<void> {
    for (const [taskId, handle] of this.runningTasks.entries()) {
      if (handle.agentId === agent.id) {
        await this.pauseOrStopTask(taskId);
      }
    }
  }

  public async getStatus(agent: Agent): Promise<{
    status: AgentStatus;
    connectionMode: ConnectionMode;
    detail: string;
  }> {
    const isRunning = Array.from(this.runningTasks.values()).some((h) => h.agentId === agent.id);
    if (isRunning) {
      return {
        status: 'working',
        connectionMode: 'spawned_real',
        detail: 'Executing local CLI child process',
      };
    }
    return {
      status: agent.status === 'offline' ? 'offline' : 'waiting',
      connectionMode: 'spawned_real',
      detail: 'Idle — ready to spawn local CLI task',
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
      if (set && set.size === 0) {
        this.listeners.delete(agentId);
      }
    };
  }

  private terminateProcessTree(child: ChildProcess, signal: NodeJS.Signals): void {
    const pid = child.pid;
    if (process.platform !== 'win32' && pid && pid > 0) {
      try {
        process.kill(-pid, signal);
        return;
      } catch {
        // Fallback to direct child kill if process group already exited
      }
    }
    try {
      child.kill(signal);
    } catch {
      // ignore
    }
  }

  public async pauseOrStopTask(taskId: string): Promise<boolean> {
    const handle = this.runningTasks.get(taskId);
    if (!handle) return false;
    handle.cancelled = true;
    clearTimeout(handle.timer);
    this.terminateProcessTree(handle.child, 'SIGTERM');
    const forceTimer = setTimeout(() => {
      if (handle.child.exitCode === null && handle.child.signalCode === null) {
        this.terminateProcessTree(handle.child, 'SIGKILL');
      }
    }, 1500);
    forceTimer.unref();
    return true;
  }

  private buildCommand(ctx: AdapterTaskContext): { shellCmd: string; displayCmd: string } {
    const explicitCmd = ctx.task.command?.trim();
    if (explicitCmd) {
      return { shellCmd: explicitCmd, displayCmd: explicitCmd };
    }

    const promptText = [ctx.task.title, ctx.task.description, ctx.task.requirements]
      .filter((part) => part && part.trim().length > 0)
      .join(' — ');

    if (ctx.agent.commandTemplate?.trim()) {
      const templated = ctx.agent.commandTemplate
        .replaceAll('{{prompt}}', shellEscape(promptText))
        .replaceAll('{{title}}', shellEscape(ctx.task.title))
        .replaceAll('{{workdir}}', shellEscape(ctx.workDir));
      return { shellCmd: templated, displayCmd: templated };
    }

    // Default safe, real workspace diagnostic execution inside workDir (zero fabrication!)
    const safeTitle = shellEscape(ctx.task.title);
    const safeReq = shellEscape(ctx.task.requirements || 'Inspect workspace context');
    const script = [
      `echo "[CLI Agent] Task: "${safeTitle}`,
      `echo "[CLI Agent] Workdir: $(pwd)"`,
      `echo "[CLI Agent] Requirements: "${safeReq}`,
      `if [ -d .git ]; then`,
      `  echo "[Git] Branch: $(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo detached)"`,
      `  echo "[Git] Status summary:"`,
      `  git status -s | head -n 20 || true`,
      `  echo "[Git] Latest commit: $(git log -1 --oneline 2>/dev/null || echo none)"`,
      `else`,
      `  echo "[Workspace] Not a git repository; listing top-level entries:"`,
      `  ls -la | head -n 20`,
      `fi`,
      `echo "[CLI Agent] Workspace inspection finished."`,
    ].join('\n');

    return {
      shellCmd: script,
      displayCmd: `workspace-inspect (${ctx.workDir})`,
    };
  }

  public async dispatchTask(ctx: AdapterTaskContext): Promise<AdapterTaskResult> {
    const workDir = resolve(ctx.workDir);
    if (!existsSync(workDir)) {
      const msg = `Working directory does not exist: ${workDir}`;
      this.emitLog(ctx.agent.id, ctx.task.id, 'error', msg, ctx.onLog);
      return { success: false, summary: '', errorMessage: msg };
    }

    const { shellCmd, displayCmd } = this.buildCommand(ctx);
    ctx.onStatus('thinking');
    this.emitLog(
      ctx.agent.id,
      ctx.task.id,
      'system',
      `Spawning local CLI process in ${workDir}: ${displayCmd}`,
      ctx.onLog
    );

    return new Promise<AdapterTaskResult>((resolveResult) => {
      const child = spawn('/bin/zsh', ['-lc', shellCmd], {
        cwd: workDir,
        detached: process.platform !== 'win32',
        env: {
          ...process.env,
          OFFICE_TASK_ID: ctx.task.id,
          OFFICE_PROJECT_ID: ctx.task.projectId,
          OFFICE_AGENT_ID: ctx.agent.id,
          OFFICE_ALLOW_MODIFY_OTHER_FILES: ctx.task.allowModifyOtherFiles ? '1' : '0',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const stdoutLines: string[] = [];
      const stderrLines: string[] = [];
      let stdoutBuf = '';
      let stderrBuf = '';

      const timeoutMs = Math.max(5, ctx.timeoutSeconds) * 1000;
      const handle: RunningTaskHandle = {
        child,
        agentId: ctx.agent.id,
        cancelled: false,
        timedOut: false,
        timer: setTimeout(() => {
          handle.timedOut = true;
          this.emitLog(
            ctx.agent.id,
            ctx.task.id,
            'error',
            `Task timed out after ${ctx.timeoutSeconds}s — terminating process group`,
            ctx.onLog
          );
          this.terminateProcessTree(child, 'SIGTERM');
          const forceTimer = setTimeout(() => {
            if (child.exitCode === null && child.signalCode === null) {
              this.terminateProcessTree(child, 'SIGKILL');
            }
          }, 1500);
          forceTimer.unref();
        }, timeoutMs),
      };

      this.runningTasks.set(ctx.task.id, handle);
      ctx.onStatus('working');

      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        stdoutBuf += chunk;
        const lines = stdoutBuf.split('\n');
        stdoutBuf = lines.pop() ?? '';
        for (const line of lines) {
          stdoutLines.push(line);
          if (stdoutLines.length > 200) stdoutLines.shift();
          this.emitLog(ctx.agent.id, ctx.task.id, 'stdout', line, ctx.onLog);
        }
      });

      child.stderr?.setEncoding('utf8');
      child.stderr?.on('data', (chunk: string) => {
        stderrBuf += chunk;
        const lines = stderrBuf.split('\n');
        stderrBuf = lines.pop() ?? '';
        for (const line of lines) {
          stderrLines.push(line);
          if (stderrLines.length > 200) stderrLines.shift();
          this.emitLog(ctx.agent.id, ctx.task.id, 'stderr', line, ctx.onLog);
        }
      });

      child.on('error', (err) => {
        clearTimeout(handle.timer);
        this.runningTasks.delete(ctx.task.id);
        this.emitLog(ctx.agent.id, ctx.task.id, 'error', `Process spawn error: ${err.message}`, ctx.onLog);
        resolveResult({
          success: false,
          summary: '',
          errorMessage: err.message,
        });
      });

      child.on('close', (code, signal) => {
        clearTimeout(handle.timer);
        this.runningTasks.delete(ctx.task.id);

        if (stdoutBuf.trim()) {
          stdoutLines.push(stdoutBuf.trim());
          this.emitLog(ctx.agent.id, ctx.task.id, 'stdout', stdoutBuf.trim(), ctx.onLog);
        }
        if (stderrBuf.trim()) {
          stderrLines.push(stderrBuf.trim());
          this.emitLog(ctx.agent.id, ctx.task.id, 'stderr', stderrBuf.trim(), ctx.onLog);
        }

        if (handle.cancelled) {
          this.emitLog(ctx.agent.id, ctx.task.id, 'warn', 'Task stopped by user.', ctx.onLog);
          resolveResult({
            success: false,
            summary: '',
            errorMessage: 'Task cancelled by user',
            cancelled: true,
          });
          return;
        }

        if (handle.timedOut) {
          resolveResult({
            success: false,
            summary: '',
            errorMessage: `Task exceeded timeout of ${ctx.timeoutSeconds}s`,
          });
          return;
        }

        if (code === 0) {
          const tail = stdoutLines.slice(-4).join(' | ').slice(0, 400);
          const summary = tail || 'CLI process exited with code 0';
          this.emitLog(ctx.agent.id, ctx.task.id, 'system', `Process completed (exit 0).`, ctx.onLog);
          resolveResult({
            success: true,
            summary,
          });
        } else {
          const errDetail =
            stderrLines.slice(-4).join(' | ').slice(0, 400) ||
            `Process exited with code ${code ?? 'null'}${signal ? ` (signal ${signal})` : ''}`;
          this.emitLog(ctx.agent.id, ctx.task.id, 'error', `Process failed: ${errDetail}`, ctx.onLog);
          resolveResult({
            success: false,
            summary: stdoutLines.slice(-2).join(' | ').slice(0, 200),
            errorMessage: errDetail,
          });
        }
      });
    });
  }
}

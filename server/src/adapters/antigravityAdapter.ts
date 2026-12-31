import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type {
  AdapterDiscoveryResult,
  Agent,
  AgentLog,
  AgentStatus,
  ConnectionMode,
  DiscoveredAntigravityProject,
  DiscoveredSessionInfo,
} from '../../../shared/types.js';
import type {
  AdapterTaskContext,
  AdapterTaskResult,
  AgentAdapter,
  LogListener,
} from './types.js';

interface AntigravityConversation {
  conversationId?: string;
  id?: string;
  annotations?: {
    title?: string;
    archived?: boolean;
    tags?: string[];
  };
  metadata?: {
    projectId?: string;
    createTime?: string;
    rootConversationId?: string;
    tags?: string[];
  };
  state?: {
    runState?: 'RUN_STATE_IDLE' | 'RUN_STATE_RUNNING' | 'RUN_STATE_CANCELLING' | string;
    summary?: string;
    updateTime?: string;
  };
}

interface ActivePoller {
  cancelled: boolean;
  agentId: string;
  conversationId?: string;
  abortController: AbortController;
}

export interface AntigravityConfigProvider {
  getApiUrl: () => string | null;
  getDefaultWorkspacePath?: () => string | null;
  pollIntervalMs?: number;
  idleConfirmMs?: number;
  noStartTimeoutMs?: number;
}

export interface AntigravityProjectDiscovery {
  available: boolean;
  detail: string;
  projects: DiscoveredAntigravityProject[];
  sessions: DiscoveredSessionInfo[];
}

const NON_PROJECT_CONTAINER_DIRS = new Set([
  'Desktop',
  'Documents',
  'Downloads',
  'Projects',
  'Developer',
  'Codebases',
  'workspace',
  'code',
]);

function mapRunState(runState?: string): AgentStatus {
  switch (runState) {
    case 'RUN_STATE_RUNNING':
      return 'working';
    case 'RUN_STATE_CANCELLING':
      return 'waiting';
    case 'RUN_STATE_IDLE':
      return 'waiting';
    default:
      return 'waiting';
  }
}

function cleanTextSnippet(raw?: string | null, maxLen = 48): string {
  if (!raw) return '';
  const cleaned = raw
    .replace(/^\/[a-zA-Z0-9:_-]+\s*/g, '')
    .replace(/^#+\s*/g, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function isUsableLocalProjectDir(candidatePath: string): boolean {
  try {
    const abs = resolve(candidatePath);
    if (!existsSync(abs) || !statSync(abs).isDirectory()) return false;
    const segments = abs.split('/').filter(Boolean);
    // Require at least /Users/<user>/<container>/<project> or depth >= 4 on macOS
    if (segments[0] === 'Users' && segments.length < 4) return false;
    const leaf = segments[segments.length - 1];
    if (NON_PROJECT_CONTAINER_DIRS.has(leaf)) return false;
    return true;
  } catch {
    return false;
  }
}

function extractTextFromTranscriptEntry(entry: Record<string, unknown>): string | null {
  const role = String(entry.role ?? entry.author ?? entry.type ?? '').toLowerCase();
  const isAssistant =
    role === 'assistant' ||
    role === 'model' ||
    role === 'ai' ||
    role === 'assistant_message';
  if (!isAssistant) return null;

  const extractString = (val: unknown): string => {
    if (typeof val === 'string') return val.trim();
    if (Array.isArray(val)) {
      return val
        .map((item) => {
          if (typeof item === 'string') return item.trim();
          if (item && typeof item === 'object') {
            const obj = item as Record<string, unknown>;
            if (typeof obj.text === 'string') return obj.text.trim();
            if (typeof obj.content === 'string') return obj.content.trim();
          }
          return '';
        })
        .filter(Boolean)
        .join('\n\n')
        .trim();
    }
    if (val && typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      if (typeof obj.content === 'string') return obj.content.trim();
      if (typeof obj.text === 'string') return obj.text.trim();
      if (Array.isArray(obj.parts)) return extractString(obj.parts);
    }
    return '';
  };

  for (const field of [entry.content, entry.text, entry.parts, entry.message, entry.response]) {
    const text = extractString(field);
    if (text.length > 0) return text;
  }
  return null;
}

function readLatestAssistantReplyFromTranscript(convId: string): string | null {
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(convId)) return null;
  try {
    const transcriptPath = join(
      homedir(),
      '.gemini',
      'antigravity',
      'brain',
      convId,
      '.system_generated',
      'logs',
      'transcript.jsonl'
    );
    if (!existsSync(transcriptPath)) return null;
    const raw = readFileSync(transcriptPath, 'utf8');
    const slice = raw.length > 262_144 ? raw.slice(-262_144) : raw;
    const lines = slice.split('\n').filter((l) => l.trim().length > 0);
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const parsed = JSON.parse(lines[i]) as Record<string, unknown>;
        const text = extractTextFromTranscriptEntry(parsed);
        if (text) return text.slice(0, 24000);
      } catch {
        // skip partial/malformed jsonl line
      }
    }
  } catch {
    // read-only best effort
  }
  return null;
}

function extractVerifiedLocalPathFromSummary(text?: string | null): string | null {
  if (!text) return null;
  // Match absolute paths like /Users/<user>/... (supporting spaces inside quoted segments)
  const matches = text.match(/\/Users\/[^\n"'`’”‘“<>|?*]+/g);
  if (!matches) return null;

  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?)\]}]+$/, '').trim();
    if (!cleaned) continue;
    if (isUsableLocalProjectDir(cleaned)) {
      return resolve(cleaned);
    }
    // Handle slightly truncated path or file inside a real local project folder
    const parent = dirname(cleaned);
    if (parent && parent !== cleaned && isUsableLocalProjectDir(parent)) {
      return resolve(parent);
    }
  }
  return null;
}

export class AntigravityAdapter implements AgentAdapter {
  public readonly adapterType = 'antigravity' as const;
  private readonly activePollers = new Map<string, ActivePoller>();
  private readonly listeners = new Map<string, Set<LogListener>>();
  private readonly configProvider?: AntigravityConfigProvider;

  constructor(configProvider?: AntigravityConfigProvider) {
    this.configProvider = configProvider;
  }

  private resolveConnection(): { baseUrl: string; csrfToken: string } | null {
    const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim();
    const envAddr = process.env.ANTIGRAVITY_LS_ADDRESS?.trim();
    const configuredUrl = this.configProvider?.getApiUrl()?.trim();

    let baseUrl: string | null = null;
    if (configuredUrl) {
      baseUrl =
        configuredUrl.startsWith('http://') || configuredUrl.startsWith('https://')
          ? configuredUrl.replace(/\/$/, '')
          : `http://${configuredUrl.replace(/\/$/, '')}`;
    } else if (envAddr) {
      baseUrl =
        envAddr.startsWith('http://') || envAddr.startsWith('https://')
          ? envAddr.replace(/\/$/, '')
          : `http://${envAddr.replace(/\/$/, '')}`;
    }

    if (!baseUrl || !csrfToken) {
      return null;
    }

    return { baseUrl, csrfToken };
  }

  private async callRpc<TResponse>(
    method: string,
    body: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<TResponse> {
    const conn = this.resolveConnection();
    if (!conn) {
      throw new Error(
        'Antigravity ConversationService not configured (missing ANTIGRAVITY_LS_ADDRESS or ANTIGRAVITY_CSRF_TOKEN)'
      );
    }

    const url = `${conn.baseUrl}/product.v1.ConversationService/${method}`;
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), 8000);
    const onParentAbort = () => timeoutController.abort();
    signal?.addEventListener('abort', onParentAbort, { once: true });

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': conn.csrfToken,
        },
        body: JSON.stringify(body),
        signal: timeoutController.signal,
      });

      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(
          `ConversationService/${method} failed (${response.status}): ${text.slice(0, 200)}`
        );
      }

      return (await response.json()) as TResponse;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onParentAbort);
    }
  }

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

  public async discoverProjects(options?: {
    workspaceProjectId?: string | null;
    workspacePath?: string | null;
    maxProjects?: number;
    maxSessionsPerProject?: number;
  }): Promise<AntigravityProjectDiscovery> {
    const conn = this.resolveConnection();
    if (!conn) {
      return {
        available: false,
        detail:
          'Antigravity ConversationService unavailable — start server inside Antigravity or configure ANTIGRAVITY_LS_ADDRESS + ANTIGRAVITY_CSRF_TOKEN.',
        projects: [],
        sessions: [],
      };
    }

    const workspaceProjectId =
      options?.workspaceProjectId !== undefined
        ? options.workspaceProjectId
        : (process.env.ANTIGRAVITY_PROJECT_ID?.trim() || null);
    const workspacePath =
      options?.workspacePath !== undefined
        ? options.workspacePath
        : (this.configProvider?.getDefaultWorkspacePath?.() ?? null);
    const maxProjects = options?.maxProjects ?? 12;
    const maxSessionsPerProject = options?.maxSessionsPerProject ?? 3;

    try {
      const res = await this.callRpc<{ conversations?: AntigravityConversation[] }>(
        'ListConversations',
        { pageSize: 50, includeArchived: false }
      );
      const conversations = Array.isArray(res.conversations) ? res.conversations : [];
      const sessions: DiscoveredSessionInfo[] = [];
      const grouped = new Map<string, DiscoveredSessionInfo[]>();

      for (const c of conversations) {
        const sessionId = c.conversationId ?? c.id ?? '';
        if (!sessionId) continue;
        const agProjectId = c.metadata?.projectId?.trim() || null;
        const summary = c.state?.summary?.trim() || null;
        const title =
          c.annotations?.title?.trim() ||
          cleanTextSnippet(summary, 42) ||
          `Session ${sessionId.slice(0, 8)}`;
        const runState = c.state?.runState ?? 'RUN_STATE_IDLE';
        const lastActivityAt = c.state?.updateTime ?? c.metadata?.createTime ?? new Date().toISOString();

        const info: DiscoveredSessionInfo = {
          sessionId,
          title,
          status: mapRunState(runState),
          projectId: agProjectId,
          summary,
          runState,
          workDir: null,
          lastActivityAt,
        };
        sessions.push(info);

        if (agProjectId) {
          const list = grouped.get(agProjectId) ?? [];
          list.push(info);
          grouped.set(agProjectId, list);
        }
      }

      const projects: DiscoveredAntigravityProject[] = [];
      for (const [agProjectId, groupSessions] of grouped.entries()) {
        // Sort newest activity first, prioritizing active running conversations
        groupSessions.sort((a, b) => {
          const aRunning = a.runState === 'RUN_STATE_RUNNING' ? 1 : 0;
          const bRunning = b.runState === 'RUN_STATE_RUNNING' ? 1 : 0;
          if (aRunning !== bRunning) return bRunning - aRunning;
          return (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? '');
        });

        // Resolve real local directory path honestly if verifiable
        let resolvedLocalPath: string | null = null;
        if (workspaceProjectId && agProjectId === workspaceProjectId && workspacePath) {
          const absWorkspace = resolve(workspacePath);
          if (existsSync(absWorkspace) && statSync(absWorkspace).isDirectory()) {
            resolvedLocalPath = absWorkspace;
          }
        }
        if (!resolvedLocalPath) {
          for (const s of groupSessions) {
            const candidate = extractVerifiedLocalPathFromSummary(s.summary);
            if (candidate) {
              resolvedLocalPath = candidate;
              break;
            }
          }
        }

        // Keep all active running sessions + up to maxSessionsPerProject recent sessions
        const activeRunning = groupSessions.filter(
          (s) => s.runState === 'RUN_STATE_RUNNING' || s.runState === 'RUN_STATE_CANCELLING'
        );
        const recentIdle = groupSessions.filter(
          (s) => s.runState !== 'RUN_STATE_RUNNING' && s.runState !== 'RUN_STATE_CANCELLING'
        );
        const selectedSessions = [
          ...activeRunning,
          ...recentIdle.slice(0, Math.max(1, maxSessionsPerProject - activeRunning.length)),
        ].slice(0, Math.max(maxSessionsPerProject, activeRunning.length));

        for (const s of selectedSessions) {
          s.workDir = resolvedLocalPath;
        }

        const primarySession = groupSessions[0];
        const name =
          primarySession?.title || `Antigravity Project ${agProjectId.slice(0, 8)}`;
        const summaryDesc = cleanTextSnippet(
          groupSessions.find((s) => s.summary)?.summary ?? null,
          200
        );
        const description =
          summaryDesc ||
          `Antigravity project with ${groupSessions.length} conversation${groupSessions.length === 1 ? '' : 's'}.`;

        projects.push({
          antigravityProjectId: agProjectId,
          name,
          description,
          resolvedLocalPath,
          sessions: selectedSessions,
          lastActivityAt: primarySession?.lastActivityAt ?? new Date().toISOString(),
        });
      }

      projects.sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
      const cappedProjects = projects.slice(0, maxProjects);

      return {
        available: true,
        detail: `Connected to Antigravity ConversationService (${cappedProjects.length} project${cappedProjects.length === 1 ? '' : 's'}, ${sessions.length} conversation${sessions.length === 1 ? '' : 's'} discovered).`,
        projects: cappedProjects,
        sessions,
      };
    } catch (err) {
      return {
        available: false,
        detail: `Antigravity ConversationService unreachable: ${err instanceof Error ? err.message : String(err)}`,
        projects: [],
        sessions: [],
      };
    }
  }

  public async discover(): Promise<AdapterDiscoveryResult> {
    const res = await this.discoverProjects();
    return {
      adapterType: 'antigravity',
      available: res.available,
      connectionMode: 'connected_real',
      detail: res.detail,
      discoveredSessions: res.sessions,
      discoveredProjects: res.projects,
    };
  }

  public async startAgent(agent: Agent): Promise<{
    status: AgentStatus;
    connectionMode: ConnectionMode;
    sessionId?: string | null;
    adapterInfo: string;
  }> {
    const discovery = await this.discover();
    if (!discovery.available) {
      return {
        status: 'offline',
        connectionMode: 'connected_real',
        sessionId: agent.sessionId,
        adapterInfo: discovery.detail,
      };
    }

    if (agent.sessionId) {
      try {
        const conv = await this.callRpc<AntigravityConversation>('GetConversation', {
          conversationId: agent.sessionId,
        });
        return {
          status: mapRunState(conv.state?.runState),
          connectionMode: 'connected_real',
          sessionId: agent.sessionId,
          adapterInfo: `Connected to Antigravity conversation ${agent.sessionId.slice(0, 8)} (${conv.state?.runState ?? 'IDLE'})`,
        };
      } catch {
        // Fall through to report ready without stale session
      }
    }

    return {
      status: 'waiting',
      connectionMode: 'connected_real',
      sessionId: agent.sessionId,
      adapterInfo:
        'Connected to Antigravity ConversationService — ready to launch task conversations.',
    };
  }

  public async stopAgent(agent: Agent): Promise<void> {
    for (const [taskId, poller] of this.activePollers.entries()) {
      if (poller.agentId === agent.id) {
        await this.pauseOrStopTask(taskId);
      }
    }
  }

  public async getStatus(agent: Agent): Promise<{
    status: AgentStatus;
    connectionMode: ConnectionMode;
    detail: string;
  }> {
    const conn = this.resolveConnection();
    if (!conn) {
      return {
        status: 'offline',
        connectionMode: 'connected_real',
        detail: 'Antigravity ConversationService not configured',
      };
    }

    if (agent.sessionId) {
      try {
        const conv = await this.callRpc<AntigravityConversation>('GetConversation', {
          conversationId: agent.sessionId,
        });
        return {
          status: mapRunState(conv.state?.runState),
          connectionMode: 'connected_real',
          detail: `Antigravity runState=${conv.state?.runState ?? 'UNKNOWN'}`,
        };
      } catch (err) {
        return {
          status: 'error',
          connectionMode: 'connected_real',
          detail: `Failed to query conversation: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    return {
      status: 'waiting',
      connectionMode: 'connected_real',
      detail: 'Antigravity ConversationService connected',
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
    const poller = this.activePollers.get(taskId);
    if (!poller) return false;
    poller.cancelled = true;
    poller.abortController.abort();
    if (poller.conversationId) {
      void this.callRpc('UpdateConversation', {
        conversationId: poller.conversationId,
        annotations: {
          tags: ['virtual-office', 'stopped-locally'],
        },
      }).catch(() => {
        // best-effort annotation only
      });
    }
    this.activePollers.delete(taskId);
    return true;
  }

  private sleep(ms: number, signal: AbortSignal): Promise<void> {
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
    const conn = this.resolveConnection();
    if (!conn) {
      const errMsg =
        'Antigravity ConversationService is unavailable (ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN not set). Switch agent to CLI Adapter or start server inside Antigravity.';
      this.emitLog(ctx.agent.id, ctx.task.id, 'error', errMsg, ctx.onLog);
      return { success: false, summary: '', errorMessage: errMsg };
    }

    const abortController = new AbortController();
    const poller: ActivePoller = {
      cancelled: false,
      agentId: ctx.agent.id,
      abortController,
    };
    this.activePollers.set(ctx.task.id, poller);

    try {
      ctx.onStatus('thinking');
      const locationLine =
        ctx.workDir && !ctx.workDir.startsWith('antigravity://')
          ? `Working Directory: ${ctx.workDir}`
          : ctx.antigravityProjectId
            ? `Antigravity Project ID: ${ctx.antigravityProjectId}`
            : '';

      const promptParts = [
        `Task: ${ctx.task.title}`,
        ctx.task.description ? `Description: ${ctx.task.description}` : '',
        ctx.task.requirements ? `Requirements: ${ctx.task.requirements}` : '',
        locationLine,
        `Allow modifying other files: ${ctx.task.allowModifyOtherFiles ? 'Yes' : 'No'}`,
      ].filter(Boolean);

      this.emitLog(
        ctx.agent.id,
        ctx.task.id,
        'system',
        `Creating Antigravity conversation via ConversationService/CreateConversation...`,
        ctx.onLog
      );

      const requestedModel = ctx.task.model?.trim();

      const createPayload: Record<string, unknown> = {
        title: `[Office] ${ctx.task.title}`,
        tags: ['virtual-office', ctx.task.projectId],
        prompt: [{ text: promptParts.join('\n') }],
      };
      if (requestedModel && requestedModel !== 'auto') {
        createPayload.model = requestedModel;
      }
      const targetAgProjectId =
        ctx.antigravityProjectId?.trim() || process.env.ANTIGRAVITY_PROJECT_ID?.trim();
      if (targetAgProjectId) {
        createPayload.projectId = targetAgProjectId;
      }

      const created = await this.callRpc<{ conversation?: AntigravityConversation }>(
        'CreateConversation',
        createPayload,
        abortController.signal
      );

      const convId = created.conversation?.conversationId ?? created.conversation?.id;
      if (!convId) {
        throw new Error('CreateConversation returned no conversationId');
      }
      poller.conversationId = convId;
      ctx.onSessionCreated?.(convId);

      const initialUpdateTime = created.conversation?.state?.updateTime?.trim() ?? '';
      const initialSummary = created.conversation?.state?.summary?.trim() ?? '';
      const startedAtMs = Date.now();

      this.emitLog(
        ctx.agent.id,
        ctx.task.id,
        'info',
        `Launched real Antigravity conversation "[Office] ${ctx.task.title}" (ID: ${convId}) — open it in the Antigravity sidebar to follow along.`,
        ctx.onLog
      );
      ctx.onStatus('working');

      const pollIntervalMs = Math.max(
        50,
        this.configProvider?.pollIntervalMs ??
          (Number(process.env.ANTIGRAVITY_POLL_INTERVAL_MS) || 2000)
      );
      const idleConfirmMs = Math.max(
        pollIntervalMs,
        this.configProvider?.idleConfirmMs ??
          (Number(process.env.ANTIGRAVITY_IDLE_CONFIRM_MS) || 15_000)
      );
      const noStartTimeoutMs = Math.max(
        idleConfirmMs,
        this.configProvider?.noStartTimeoutMs ??
          (Number(process.env.ANTIGRAVITY_NO_START_TIMEOUT_MS) || 45_000)
      );

      const deadline = startedAtMs + Math.max(15, ctx.timeoutSeconds) * 1000;
      let sawRunning = created.conversation?.state?.runState === 'RUN_STATE_RUNNING';
      let lastSummary = initialSummary;
      let warnedSlowStart = false;

      while (Date.now() < deadline && !poller.cancelled) {
        await this.sleep(pollIntervalMs, abortController.signal);
        const conv = await this.callRpc<AntigravityConversation>(
          'GetConversation',
          { conversationId: convId },
          abortController.signal
        );
        const runState = conv.state?.runState ?? 'RUN_STATE_IDLE';
        const summary = conv.state?.summary?.trim() || '';
        const updateTime = conv.state?.updateTime?.trim() || '';
        const elapsedMs = Date.now() - startedAtMs;

        if (summary && summary !== lastSummary) {
          lastSummary = summary;
          this.emitLog(ctx.agent.id, ctx.task.id, 'info', `[Antigravity] ${summary}`, ctx.onLog);
        }

        if (runState === 'RUN_STATE_RUNNING') {
          sawRunning = true;
          ctx.onStatus('working');
          continue;
        }

        if (runState === 'RUN_STATE_CANCELLING') {
          ctx.onStatus('waiting');
          continue;
        }

        // RUN_STATE_IDLE: never prematurely complete after a few seconds!
        const hasRealProgress =
          (summary.length > 0 && summary !== initialSummary) ||
          (updateTime.length > 0 && updateTime !== initialUpdateTime);

        if (sawRunning) {
          this.emitLog(
            ctx.agent.id,
            ctx.task.id,
            'system',
            `Antigravity conversation ${convId} completed execution (RUN_STATE_RUNNING → RUN_STATE_IDLE).`,
            ctx.onLog
          );
          const transcriptReply = readLatestAssistantReplyFromTranscript(convId);
          return {
            success: true,
            summary: lastSummary || `Antigravity conversation ${convId} completed.`,
            assistantReply: transcriptReply || lastSummary || `Antigravity conversation ${convId} completed.`,
            sessionId: convId,
          };
        }

        if (elapsedMs >= idleConfirmMs && hasRealProgress) {
          this.emitLog(
            ctx.agent.id,
            ctx.task.id,
            'system',
            `Antigravity conversation ${convId} finished a verified turn and returned to RUN_STATE_IDLE.`,
            ctx.onLog
          );
          const transcriptReply = readLatestAssistantReplyFromTranscript(convId);
          return {
            success: true,
            summary: lastSummary || `Antigravity conversation ${convId} completed.`,
            assistantReply: transcriptReply || lastSummary || `Antigravity conversation ${convId} completed.`,
            sessionId: convId,
          };
        }

        if (!warnedSlowStart && elapsedMs >= Math.min(30_000, noStartTimeoutMs * 0.65)) {
          warnedSlowStart = true;
          this.emitLog(
            ctx.agent.id,
            ctx.task.id,
            'warn',
            `Antigravity conversation ${convId} is still RUN_STATE_IDLE with no updates yet — continuing to wait...`,
            ctx.onLog
          );
        }

        if (elapsedMs >= noStartTimeoutMs && !hasRealProgress) {
          const errMsg = `Antigravity conversation ${convId} remained RUN_STATE_IDLE with no updates after ${Math.round(noStartTimeoutMs / 1000)}s. Open "[Office] ${ctx.task.title}" in the Antigravity sidebar to inspect or run it directly.`;
          this.emitLog(ctx.agent.id, ctx.task.id, 'warn', errMsg, ctx.onLog);
          return {
            success: false,
            summary: lastSummary,
            errorMessage: errMsg,
            sessionId: convId,
          };
        }
      }

      if (poller.cancelled) {
        this.emitLog(
          ctx.agent.id,
          ctx.task.id,
          'warn',
          `Stopped tracking Antigravity conversation ${convId} locally (note: ConversationService does not expose a CancelConversation RPC).`,
          ctx.onLog
        );
        return {
          success: false,
          summary: lastSummary,
          errorMessage: 'Stopped locally (ConversationService has no CancelConversation RPC)',
          sessionId: convId,
          cancelled: true,
        };
      }

      const timeoutErr = `Timed out waiting for Antigravity conversation ${convId} after ${ctx.timeoutSeconds}s`;
      this.emitLog(ctx.agent.id, ctx.task.id, 'error', timeoutErr, ctx.onLog);
      return {
        success: false,
        summary: lastSummary,
        errorMessage: timeoutErr,
        sessionId: convId,
      };
    } catch (err) {
      if (poller.cancelled) {
        return {
          success: false,
          summary: '',
          errorMessage: 'Stopped locally by user',
          sessionId: poller.conversationId ?? null,
          cancelled: true,
        };
      }
      const message = err instanceof Error ? err.message : String(err);
      this.emitLog(
        ctx.agent.id,
        ctx.task.id,
        'error',
        `AntigravityAdapter error: ${message}`,
        ctx.onLog
      );
      return {
        success: false,
        summary: '',
        errorMessage: message,
        sessionId: poller.conversationId ?? null,
      };
    } finally {
      this.activePollers.delete(ctx.task.id);
    }
  }
}

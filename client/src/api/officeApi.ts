import type {
  AdapterDiscoveryResult,
  Agent,
  AgentLog,
  CreateAgentInput,
  CreateProjectInput,
  CreateTaskInput,
  MeetingSession,
  OfficeSettings,
  OfficeStateSnapshot,
  Project,
  Task,
  TaskMessage,
  UpdateProjectInput,
  UpdateSettingsInput,
} from '@shared/types'

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {}
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }
  const res = await fetch(url, {
    ...options,
    headers: {
      ...headers,
      ...(options?.headers ?? {}),
    },
  })
  if (!res.ok) {
    let msg = `Request failed (${res.status})`
    try {
      const body = await res.json()
      if (body?.error || body?.message) {
        msg = body.error || body.message
      }
    } catch {
      // ignore non-json error bodies
    }
    throw new Error(msg)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export interface LocalModelInfo {
  id: string
  label: string
  tier: string
  provider: string
  available: boolean
}

export const officeApi = {
  getState: () => request<OfficeStateSnapshot>('/api/state'),
  getModels: () =>
    request<{ models: LocalModelInfo[]; antigravityAvailable?: boolean }>('/api/models'),

  // Settings
  updateSettings: (input: UpdateSettingsInput) =>
    request<OfficeSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  addScanRoot: (path: string) =>
    request<{ settings: OfficeSettings; scanResult?: { projects?: Project[] } | null }>('/api/settings/scan-roots', {
      method: 'POST',
      body: JSON.stringify({ path }),
    }),
  removeScanRoot: (path: string) =>
    request<{ settings: OfficeSettings }>('/api/settings/scan-roots', {
      method: 'DELETE',
      body: JSON.stringify({ path }),
    }),

  // Projects
  createProject: (input: CreateProjectInput) =>
    request<Project>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateProject: (id: string, input: UpdateProjectInput) =>
    request<Project>(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteProject: (id: string) =>
    request<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  scanProjects: (roots?: string[]) =>
    request<{
      projects: Project[]
      scannedCount: number
      localScannedCount?: number
      createdCount?: number
      antigravityProjectsCount?: number
      antigravityAgentsCount?: number
      antigravityAvailable?: boolean
    }>('/api/projects/scan', {
      method: 'POST',
      body: JSON.stringify(roots ? { roots } : {}),
    }),
  refreshProject: (id: string) =>
    request<Project>(`/api/projects/${encodeURIComponent(id)}/refresh`, {
      method: 'POST',
    }),

  // Agents
  createAgent: (input: CreateAgentInput) =>
    request<Agent>('/api/agents', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  startAgent: (id: string) =>
    request<Agent>(`/api/agents/${encodeURIComponent(id)}/start`, {
      method: 'POST',
    }),
  stopAgent: (id: string) =>
    request<Agent>(`/api/agents/${encodeURIComponent(id)}/stop`, {
      method: 'POST',
    }),
  getAgentLogs: (id: string, limit = 200) =>
    request<AgentLog[]>(`/api/agents/${encodeURIComponent(id)}/logs?limit=${limit}`),
  discoverAgents: () =>
    request<{ adapters: AdapterDiscoveryResult[]; importedAgents: Agent[] }>('/api/agents/discover', {
      method: 'POST',
    }),

  // Tasks
  createTask: (input: CreateTaskInput) =>
    request<{ task: Task; subTasks: Task[]; meeting: MeetingSession | null }>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  dispatchTask: (id: string) =>
    request<{ dispatched: boolean; task: Task }>(`/api/tasks/${encodeURIComponent(id)}/dispatch`, {
      method: 'POST',
    }),
  stopTask: (id: string) =>
    request<Task>(`/api/tasks/${encodeURIComponent(id)}/stop`, {
      method: 'POST',
    }),
  retryTask: (id: string) =>
    request<Task>(`/api/tasks/${encodeURIComponent(id)}/retry`, {
      method: 'POST',
    }),
  deleteTask: (id: string) =>
    request<{ ok: boolean }>(`/api/tasks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  completeInboxTask: (
    taskId: string,
    input: { success: boolean; summary?: string; errorMessage?: string }
  ) =>
    request<{ task: Task; agent: Agent | null; project: Project | null }>(
      `/api/inbox/${encodeURIComponent(taskId)}/complete`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),
  getTaskMessages: (taskId: string) =>
    request<{ messages: TaskMessage[]; task: Task }>(
      `/api/tasks/${encodeURIComponent(taskId)}/messages`
    ),
  postTaskMessage: (
    taskId: string,
    input: { content: string; model?: string | null; mode?: 'current_session_inbox' | 'antigravity_session' }
  ) =>
    request<{ message: TaskMessage; task: Task }>(
      `/api/tasks/${encodeURIComponent(taskId)}/messages`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),

  // Meetings
  endMeeting: (id: string) =>
    request<MeetingSession>(`/api/meetings/${encodeURIComponent(id)}/end`, {
      method: 'POST',
    }),
}

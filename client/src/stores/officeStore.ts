import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type {
  ActivityEvent,
  Agent,
  AgentLog,
  CreateAgentInput,
  CreateProjectInput,
  CreateTaskInput,
  MeetingSession,
  NotificationPayload,
  OfficeOverview,
  OfficeSettings,
  OfficeStateSnapshot,
  Project,
  Task,
  TaskMessage,
  UpdateProjectInput,
  UpdateSettingsInput,
  WsEvent,
} from '@shared/types'
import { officeApi, type LocalModelInfo } from '@/api/officeApi'
import { soundEngine } from '@/engine/soundEngine'
import type { PerfMode } from '@/engine/types'
import { t } from '@/i18n'

export type PanelKind =
  | 'project'
  | 'agent'
  | 'taskDispatch'
  | 'pmOffice'
  | 'taskCenter'
  | 'settings'
  | 'meetingRoom'
  | 'agentsList'
  | 'aiChat'

export interface OpenPanel {
  id: string
  kind: PanelKind
  targetId?: string | null
  presetProjectId?: string | null
  presetAgentId?: string | null
  zIndex: number
}

export interface ToastItem extends NotificationPayload {
  read: boolean
  actionLabel?: string
  actionPanel?: PanelKind
  actionTargetId?: string | null
}

export const useOfficeStore = defineStore('office', () => {
  // Core backend state
  const settings = ref<OfficeSettings>({
    scanRoots: [],
    antigravityApiUrl: null,
    defaultTaskTimeoutSeconds: 180,
    autoScanOnStartup: true,
  })
  const projects = ref<Project[]>([])
  const agents = ref<Agent[]>([])
  const tasks = ref<Task[]>([])
  const meetings = ref<MeetingSession[]>([])
  const activities = ref<ActivityEvent[]>([])
  const overview = ref<OfficeOverview>({
    totalProjects: 0,
    activeProjects: 0,
    totalAgents: 0,
    onlineAgents: 0,
    workingAgents: 0,
    errorAgents: 0,
    tasksByStatus: {
      pending: 0,
      in_progress: 0,
      review: 0,
      completed: 0,
      failed: 0,
    },
    activeMeetings: 0,
    adapters: [],
    alerts: [],
  })

  // Live logs keyed by agentId & contextual chat messages keyed by taskId
  const logsByAgentId = ref<Record<string, AgentLog[]>>({})
  const messagesByTaskId = ref<Record<string, TaskMessage[]>>({})
  const availableModels = ref<LocalModelInfo[]>([])

  // Connection & UI state
  const wsStatus = ref<'connecting' | 'connected' | 'disconnected'>('connecting')
  const scanning = ref(false)
  const notifications = ref<ToastItem[]>([])
  const activeToasts = ref<ToastItem[]>([])
  const nowMs = ref(Date.now())
  const perfMode = ref<PerfMode>(
    (() => {
      try {
        return localStorage.getItem('office_perf_mode') === 'eco' ? 'eco' : 'balanced'
      } catch {
        return 'balanced'
      }
    })()
  )

  function setPerfMode(mode: PerfMode) {
    perfMode.value = mode
    try {
      localStorage.setItem('office_perf_mode', mode)
    } catch {
      // ignore
    }
  }

  function togglePerfMode() {
    setPerfMode(perfMode.value === 'eco' ? 'balanced' : 'eco')
  }

  // Floating panel management
  const openPanels = ref<OpenPanel[]>([])
  let nextZIndex = 40

  // Internals for WS & ticker
  let ws: WebSocket | null = null
  let reconnectTimer: number | null = null
  let pingTimer: number | null = null
  let clockTimer: number | null = null
  let reconnectAttempt = 0
  let disposed = false

  // Computed helpers
  const onlineAgentCount = computed(() =>
    agents.value.filter((a) => a.status !== 'offline').length
  )
  const activeTaskCount = computed(() =>
    tasks.value.filter((t) => t.status === 'in_progress' || t.status === 'review').length
  )
  const unreadNotificationsCount = computed(() =>
    notifications.value.filter((n) => !n.read).length
  )

  const projectById = (id: string | null | undefined) =>
    id ? projects.value.find((p) => p.id === id) ?? null : null
  const agentById = (id: string | null | undefined) =>
    id ? agents.value.find((a) => a.id === id) ?? null : null

  function recomputeOverviewFallback() {
    const tasksByStatus: OfficeOverview['tasksByStatus'] = {
      pending: 0,
      in_progress: 0,
      review: 0,
      completed: 0,
      failed: 0,
    }
    for (const t of tasks.value) {
      tasksByStatus[t.status] = (tasksByStatus[t.status] ?? 0) + 1
    }
    overview.value = {
      ...overview.value,
      totalProjects: projects.value.length,
      activeProjects: projects.value.filter((p) => p.stage === 'active').length,
      totalAgents: agents.value.length,
      onlineAgents: agents.value.filter((a) => a.status !== 'offline').length,
      workingAgents: agents.value.filter((a) => a.status === 'working' || a.status === 'thinking').length,
      errorAgents: agents.value.filter((a) => a.status === 'error').length,
      tasksByStatus,
      activeMeetings: meetings.value.filter((m) => m.active).length,
    }
  }

  function applySnapshot(snapshot: OfficeStateSnapshot) {
    settings.value = snapshot.settings
    projects.value = snapshot.projects
    agents.value = snapshot.agents
    tasks.value = snapshot.tasks
    meetings.value = snapshot.meetings
    activities.value = snapshot.activities
    overview.value = snapshot.overview
  }

  function upsertById<T extends { id: string }>(list: T[], item: T) {
    const idx = list.findIndex((x) => x.id === item.id)
    if (idx >= 0) {
      list[idx] = item
    } else {
      list.unshift(item)
    }
  }

  function pushNotification(
    n: NotificationPayload,
    action?: { actionLabel?: string; actionPanel?: PanelKind; actionTargetId?: string | null }
  ) {
    const toast: ToastItem = {
      ...n,
      read: false,
      actionLabel: action?.actionLabel,
      actionPanel: action?.actionPanel,
      actionTargetId: action?.actionTargetId ?? null,
    }
    notifications.value.unshift(toast)
    if (notifications.value.length > 50) notifications.value.length = 50
    activeToasts.value.unshift(toast)
    if (activeToasts.value.length > 4) activeToasts.value.length = 4
    window.setTimeout(() => {
      activeToasts.value = activeToasts.value.filter((t) => t.id !== toast.id)
    }, 6000)
  }

  function pushLocalToast(
    severity: NotificationPayload['severity'],
    title: string,
    message: string,
    action?: { actionLabel?: string; actionPanel?: PanelKind; actionTargetId?: string | null }
  ) {
    pushNotification(
      {
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        severity,
        title,
        message,
        timestamp: new Date().toISOString(),
      },
      action
    )
  }

  function markAllNotificationsRead() {
    for (const n of notifications.value) n.read = true
  }

  function dismissToast(id: string) {
    activeToasts.value = activeToasts.value.filter((t) => t.id !== id)
  }

  // Floating panel actions
  function openPanel(
    kind: PanelKind,
    opts?: { targetId?: string | null; presetProjectId?: string | null; presetAgentId?: string | null }
  ) {
    const key =
      kind === 'project' || kind === 'agent' || kind === 'aiChat'
        ? `${kind}:${opts?.targetId ?? ''}`
        : kind
    const existing = openPanels.value.find((p) => p.id === key)
    nextZIndex += 1
    if (existing) {
      existing.zIndex = nextZIndex
      if (opts?.presetProjectId !== undefined) existing.presetProjectId = opts.presetProjectId
      if (opts?.presetAgentId !== undefined) existing.presetAgentId = opts.presetAgentId
      if (kind === 'aiChat' && opts?.targetId) {
        void fetchTaskMessages(opts.targetId)
      }
      return
    }
    openPanels.value.push({
      id: key,
      kind,
      targetId: opts?.targetId ?? null,
      presetProjectId: opts?.presetProjectId ?? null,
      presetAgentId: opts?.presetAgentId ?? null,
      zIndex: nextZIndex,
    })
    if (kind === 'agent' && opts?.targetId) {
      void fetchAgentLogs(opts.targetId)
    } else if (kind === 'aiChat' && opts?.targetId) {
      void fetchTaskMessages(opts.targetId)
    }
  }

  function focusPanel(id: string) {
    const found = openPanels.value.find((p) => p.id === id)
    if (found) {
      nextZIndex += 1
      found.zIndex = nextZIndex
    }
  }

  function closePanel(id: string) {
    openPanels.value = openPanels.value.filter((p) => p.id !== id)
  }

  function closeTopPanel(): boolean {
    if (openPanels.value.length === 0) return false
    let top = openPanels.value[0]
    for (const p of openPanels.value) {
      if (p.zIndex > top.zIndex) top = p
    }
    closePanel(top.id)
    return true
  }

  // WebSocket handling
  function handleWsEvent(event: WsEvent) {
    switch (event.type) {
      case 'state:sync':
        applySnapshot(event.payload)
        break
      case 'project:update':
        upsertById(projects.value, event.payload)
        recomputeOverviewFallback()
        break
      case 'project:delete':
        projects.value = projects.value.filter((p) => p.id !== event.payload.id)
        recomputeOverviewFallback()
        break
      case 'agent:update':
        upsertById(agents.value, event.payload)
        recomputeOverviewFallback()
        break
      case 'agent:delete':
        agents.value = agents.value.filter((a) => a.id !== event.payload.id)
        recomputeOverviewFallback()
        break
      case 'task:update': {
        const prev = tasks.value.find((t) => t.id === event.payload.id)
        upsertById(tasks.value, event.payload)
        if (prev?.status !== event.payload.status) {
          if (event.payload.status === 'completed') soundEngine.playTaskCompleted()
          else if (event.payload.status === 'failed') soundEngine.playTaskFailed()
        }
        recomputeOverviewFallback()
        break
      }
      case 'task:delete':
        tasks.value = tasks.value.filter((t) => t.id !== event.payload.id)
        recomputeOverviewFallback()
        break
      case 'log:append': {
        const log = event.payload
        const list = logsByAgentId.value[log.agentId] ?? []
        if (!list.some((l) => l.id === log.id)) {
          list.push(log)
          if (list.length > 400) list.splice(0, list.length - 400)
          logsByAgentId.value[log.agentId] = list
        }
        break
      }
      case 'chat:message': {
        const msg = event.payload
        const list = messagesByTaskId.value[msg.taskId] ?? []
        if (!list.some((m) => m.id === msg.id)) {
          list.push(msg)
          messagesByTaskId.value[msg.taskId] = list
          if (msg.role === 'assistant') {
            soundEngine.playInteract()
          }
        }
        break
      }
      case 'meeting:update':
        upsertById(meetings.value, event.payload)
        recomputeOverviewFallback()
        break
      case 'activity:append':
        activities.value.unshift(event.payload)
        if (activities.value.length > 100) activities.value.length = 100
        break
      case 'overview:update':
        overview.value = event.payload
        break
      case 'settings:update':
        settings.value = event.payload
        break
      case 'notification':
        pushNotification(event.payload)
        break
      case 'pong':
        break
    }
  }

  function connectWebSocket() {
    if (disposed) return
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      return
    }
    wsStatus.value = 'connecting'
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const wsUrl = `${proto}//${window.location.host}/ws`

    try {
      const socket = new WebSocket(wsUrl)
      ws = socket

      socket.onopen = () => {
        wsStatus.value = 'connected'
        reconnectAttempt = 0
        socket.send(JSON.stringify({ type: 'sync' }))
        if (pingTimer) window.clearInterval(pingTimer)
        pingTimer = window.setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'ping' }))
          }
        }, 25000)
      }

      socket.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(msg.data) as WsEvent
          handleWsEvent(parsed)
        } catch {
          // ignore malformed messages
        }
      }

      socket.onclose = () => {
        wsStatus.value = 'disconnected'
        if (pingTimer) {
          window.clearInterval(pingTimer)
          pingTimer = null
        }
        if (!disposed) {
          const delay = Math.min(8000, 1000 * Math.pow(1.6, reconnectAttempt))
          reconnectAttempt += 1
          reconnectTimer = window.setTimeout(() => {
            connectWebSocket()
          }, delay)
        }
      }

      socket.onerror = () => {
        socket.close()
      }
    } catch {
      wsStatus.value = 'disconnected'
    }
  }

  let idleClockTicks = 0

  async function init() {
    disposed = false
    if (!clockTimer) {
      // Smart clock tick: 1s only when an agent is actively working/thinking; throttled to 15s when idle & skipped when tab hidden!
      clockTimer = window.setInterval(() => {
        if (document.hidden) return
        const hasActiveTimer = agents.value.some(
          (a) => a.status === 'working' || a.status === 'thinking'
        )
        if (hasActiveTimer) {
          idleClockTicks = 0
          nowMs.value = Date.now()
        } else {
          idleClockTicks += 1
          if (idleClockTicks >= 15) {
            idleClockTicks = 0
            nowMs.value = Date.now()
          }
        }
      }, 1000)
    }
    await fetchInitialState()
    void fetchModels()
    connectWebSocket()
  }

  function cleanup() {
    disposed = true
    if (reconnectTimer) window.clearTimeout(reconnectTimer)
    if (pingTimer) window.clearInterval(pingTimer)
    if (clockTimer) window.clearInterval(clockTimer)
    if (ws) {
      ws.close()
      ws = null
    }
  }

  // REST Actions
  async function fetchInitialState() {
    try {
      const snapshot = await officeApi.getState()
      applySnapshot(snapshot)
    } catch {
      // keep existing state if server is temporarily unreachable
    }
  }

  async function fetchModels() {
    try {
      const res = await officeApi.getModels()
      if (Array.isArray(res.models) && res.models.length > 0) {
        availableModels.value = res.models
      }
    } catch {
      // fallback handled gracefully by UI helpers
    }
  }

  async function scanProjects(roots?: string[]) {
    scanning.value = true
    try {
      const res = await officeApi.scanProjects(roots)
      if (Array.isArray(res.projects)) {
        projects.value = res.projects
      }
      await fetchInitialState()

      const agyProjects = res.antigravityProjectsCount ?? 0
      const agyAgents = res.antigravityAgentsCount ?? 0
      const localCount = res.localScannedCount ?? 0

      if (res.antigravityAvailable) {
        pushLocalToast(
          'success',
          t('toastScanCompleteTitle'),
          t('toastScanCompleteMsg', { agyProjects, agyAgents, localCount })
        )
      } else {
        pushLocalToast(
          'warning',
          t('toastScanOfflineTitle'),
          t('toastScanOfflineMsg', { count: projects.value.length })
        )
      }
      return res
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('toastScanFailed')
      pushLocalToast('error', t('toastScanFailed'), msg)
      throw err
    } finally {
      scanning.value = false
    }
  }

  async function addScanRoot(path: string) {
    const trimmed = path.trim()
    if (!trimmed) return
    const res = await officeApi.addScanRoot(trimmed)
    settings.value = res.settings
    if (res.scanResult) {
      await fetchInitialState()
    }
    pushLocalToast('info', t('toastRootAdded'), trimmed)
  }

  async function removeScanRoot(path: string) {
    const res = await officeApi.removeScanRoot(path)
    settings.value = res.settings
  }

  async function updateSettings(input: UpdateSettingsInput) {
    const updated = await officeApi.updateSettings(input)
    settings.value = updated
    pushLocalToast('success', t('toastSettingsSavedTitle'), t('toastSettingsSavedMsg'))
  }

  async function createProject(input: CreateProjectInput) {
    const created = await officeApi.createProject(input)
    upsertById(projects.value, created)
    recomputeOverviewFallback()
    pushLocalToast('success', t('toastProjectAddedTitle'), t('toastProjectAddedMsg', { name: created.name }))
    return created
  }

  async function updateProject(id: string, input: UpdateProjectInput) {
    const updated = await officeApi.updateProject(id, input)
    upsertById(projects.value, updated)
    return updated
  }

  async function deleteProject(id: string) {
    await officeApi.deleteProject(id)
    projects.value = projects.value.filter((p) => p.id !== id)
    closePanel(`project:${id}`)
    recomputeOverviewFallback()
    pushLocalToast('info', t('toastProjectRemovedTitle'), t('toastProjectRemovedMsg'))
  }

  async function refreshProject(id: string) {
    const updated = await officeApi.refreshProject(id)
    upsertById(projects.value, updated)
    return updated
  }

  async function createAgent(input: CreateAgentInput) {
    const created = await officeApi.createAgent(input)
    upsertById(agents.value, created)
    recomputeOverviewFallback()
    pushLocalToast('success', t('toastAgentAddedTitle'), t('toastAgentAddedMsg', { name: created.name }))
    return created
  }

  async function startAgent(id: string) {
    const updated = await officeApi.startAgent(id)
    upsertById(agents.value, updated)
    return updated
  }

  async function stopAgent(id: string) {
    const updated = await officeApi.stopAgent(id)
    upsertById(agents.value, updated)
    return updated
  }

  async function discoverAgents() {
    const res = await officeApi.discoverAgents()
    await fetchInitialState()
    pushLocalToast('info', t('toastDiscoverTitle'), t('toastDiscoverMsg'))
    return res
  }

  async function fetchAgentLogs(agentId: string) {
    try {
      const logs = await officeApi.getAgentLogs(agentId, 250)
      logsByAgentId.value[agentId] = logs
    } catch {
      // keep existing logs if request fails
    }
  }

  async function createTask(input: CreateTaskInput) {
    const trimmedTitle = input.title.trim()
    const res = await officeApi.createTask({
      ...input,
      title: trimmedTitle,
    })
    const created: Task = {
      ...res.task,
      title: res.task?.title?.trim() || trimmedTitle,
    }
    if (created?.id) {
      upsertById(tasks.value, created)
      if (created.dispatchMode === 'current_session_inbox') {
        soundEngine.playInteract()
      } else {
        soundEngine.playTaskDispatched()
      }
    }
    if (Array.isArray(res.subTasks)) {
      for (const st of res.subTasks) {
        if (st?.id) upsertById(tasks.value, st)
      }
    }
    if (res.meeting?.id) {
      upsertById(meetings.value, res.meeting)
    }
    recomputeOverviewFallback()
    return created
  }

  async function dispatchTask(id: string) {
    const res = await officeApi.dispatchTask(id)
    const updated = res.task
    if (updated?.id) {
      upsertById(tasks.value, updated)
    }
    return updated
  }

  async function stopTask(id: string) {
    const updated = await officeApi.stopTask(id)
    upsertById(tasks.value, updated)
    return updated
  }

  async function retryTask(id: string) {
    const updated = await officeApi.retryTask(id)
    upsertById(tasks.value, updated)
    return updated
  }

  async function deleteTask(id: string) {
    await officeApi.deleteTask(id)
    tasks.value = tasks.value.filter((t) => t.id !== id)
    recomputeOverviewFallback()
  }

  async function completeInboxTask(
    taskId: string,
    input: { success: boolean; summary?: string; errorMessage?: string }
  ) {
    const res = await officeApi.completeInboxTask(taskId, input)
    if (res.task?.id) upsertById(tasks.value, res.task)
    if (res.agent?.id) upsertById(agents.value, res.agent)
    if (res.project?.id) upsertById(projects.value, res.project)
    recomputeOverviewFallback()
    return res.task
  }

  async function fetchTaskMessages(taskId: string) {
    try {
      const res = await officeApi.getTaskMessages(taskId)
      if (Array.isArray(res.messages)) {
        messagesByTaskId.value[taskId] = res.messages
      }
      if (res.task?.id) {
        upsertById(tasks.value, res.task)
      }
    } catch {
      // keep existing messages if request fails
    }
  }

  async function sendTaskMessage(
    taskId: string,
    content: string,
    model?: string | null,
    mode: 'current_session_inbox' | 'antigravity_session' = 'current_session_inbox'
  ) {
    const res = await officeApi.postTaskMessage(taskId, {
      content,
      model: model ?? null,
      mode,
    })
    if (res.message?.id) {
      const list = messagesByTaskId.value[taskId] ?? []
      if (!list.some((m) => m.id === res.message.id)) {
        list.push(res.message)
        messagesByTaskId.value[taskId] = list
      }
    }
    if (res.task?.id) {
      upsertById(tasks.value, res.task)
      recomputeOverviewFallback()
    }
    return res
  }

  async function endMeeting(id: string) {
    const updated = await officeApi.endMeeting(id)
    upsertById(meetings.value, updated)
    recomputeOverviewFallback()
  }

  return {
    settings,
    projects,
    agents,
    tasks,
    meetings,
    activities,
    overview,
    logsByAgentId,
    messagesByTaskId,
    availableModels,
    wsStatus,
    scanning,
    notifications,
    activeToasts,
    nowMs,
    perfMode,
    setPerfMode,
    togglePerfMode,
    openPanels,
    onlineAgentCount,
    activeTaskCount,
    unreadNotificationsCount,
    projectById,
    agentById,
    init,
    cleanup,
    openPanel,
    focusPanel,
    closePanel,
    closeTopPanel,
    markAllNotificationsRead,
    dismissToast,
    pushLocalToast,
    scanProjects,
    addScanRoot,
    removeScanRoot,
    updateSettings,
    createProject,
    updateProject,
    deleteProject,
    refreshProject,
    createAgent,
    startAgent,
    stopAgent,
    discoverAgents,
    fetchAgentLogs,
    createTask,
    dispatchTask,
    stopTask,
    retryTask,
    deleteTask,
    completeInboxTask,
    fetchTaskMessages,
    sendTaskMessage,
    endMeeting,
  }
})

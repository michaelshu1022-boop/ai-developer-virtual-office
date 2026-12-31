import { t } from '@/i18n'

export type AgentStatusKey = 'working' | 'thinking' | 'waiting' | 'completed' | 'error' | 'offline'
export type ConnectionModeKey = 'connected_real' | 'spawned_real' | 'simulated'
export type TaskStatusKey = 'pending' | 'in_progress' | 'review' | 'completed' | 'failed'
export type TaskPriorityKey = 'low' | 'medium' | 'high' | 'urgent'

export const AGENT_STATUS_META: Record<
  AgentStatusKey,
  { color: string; bg: string; dot: string; hex: number }
> = {
  working: {
    color: 'text-emerald-700',
    bg: 'bg-emerald-100/90 border-emerald-300/80',
    dot: 'bg-emerald-500',
    hex: 0x10b981,
  },
  thinking: {
    color: 'text-amber-700',
    bg: 'bg-amber-100/90 border-amber-300/80',
    dot: 'bg-amber-500',
    hex: 0xf59e0b,
  },
  waiting: {
    color: 'text-sky-700',
    bg: 'bg-sky-100/90 border-sky-300/80',
    dot: 'bg-sky-500',
    hex: 0x0ea5e9,
  },
  completed: {
    color: 'text-teal-700',
    bg: 'bg-teal-100/90 border-teal-300/80',
    dot: 'bg-teal-500',
    hex: 0x14b8a6,
  },
  error: {
    color: 'text-rose-700',
    bg: 'bg-rose-100/90 border-rose-300/80',
    dot: 'bg-rose-500',
    hex: 0xf43f5e,
  },
  offline: {
    color: 'text-slate-600',
    bg: 'bg-slate-200/90 border-slate-300/80',
    dot: 'bg-slate-400',
    hex: 0x94a3b8,
  },
}

export function getAgentStatusLabel(status: AgentStatusKey): string {
  switch (status) {
    case 'working':
      return t('statusWorking')
    case 'thinking':
      return t('statusThinking')
    case 'waiting':
      return t('statusWaiting')
    case 'completed':
      return t('statusCompleted')
    case 'error':
      return t('statusError')
    case 'offline':
      return t('statusOffline')
  }
}

export const CONNECTION_MODE_META: Record<ConnectionModeKey, { badgeClass: string }> = {
  connected_real: { badgeClass: 'bg-emerald-600 text-white border-emerald-700' },
  spawned_real: { badgeClass: 'bg-blue-600 text-white border-blue-700' },
  simulated: { badgeClass: 'bg-slate-600 text-white border-slate-700' },
}

export function getConnectionModeLabel(mode: ConnectionModeKey): string {
  switch (mode) {
    case 'connected_real':
      return t('connRealLabel')
    case 'spawned_real':
      return t('connSpawnedLabel')
    case 'simulated':
      return t('connSimLabel')
  }
}

export function getConnectionModeShort(mode: ConnectionModeKey): string {
  switch (mode) {
    case 'connected_real':
      return t('connRealShort')
    case 'spawned_real':
      return t('connSpawnedShort')
    case 'simulated':
      return t('connSimShort')
  }
}

export function getConnectionModeTooltip(mode: ConnectionModeKey): string {
  switch (mode) {
    case 'connected_real':
      return t('connRealTooltip')
    case 'spawned_real':
      return t('connSpawnedTooltip')
    case 'simulated':
      return t('connSimTooltip')
  }
}

export const TASK_STATUS_META: Record<TaskStatusKey, { badgeClass: string; headerColor: string }> = {
  pending: {
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
    headerColor: '#64748b',
  },
  in_progress: {
    badgeClass: 'bg-blue-100 text-blue-700 border-blue-300',
    headerColor: '#2563eb',
  },
  review: {
    badgeClass: 'bg-amber-100 text-amber-700 border-amber-300',
    headerColor: '#d97706',
  },
  completed: {
    badgeClass: 'bg-emerald-100 text-emerald-700 border-emerald-300',
    headerColor: '#059669',
  },
  failed: {
    badgeClass: 'bg-rose-100 text-rose-700 border-rose-300',
    headerColor: '#e11d48',
  },
}

export function getTaskStatusLabel(status: TaskStatusKey): string {
  switch (status) {
    case 'pending':
      return t('taskPending')
    case 'in_progress':
      return t('taskInProgress')
    case 'review':
      return t('taskReview')
    case 'completed':
      return t('taskCompleted')
    case 'failed':
      return t('taskFailed')
  }
}

export const PRIORITY_META: Record<TaskPriorityKey, { badgeClass: string }> = {
  low: { badgeClass: 'bg-slate-100 text-slate-600 border-slate-200' },
  medium: { badgeClass: 'bg-sky-100 text-sky-700 border-sky-200' },
  high: { badgeClass: 'bg-amber-100 text-amber-800 border-amber-200' },
  urgent: { badgeClass: 'bg-rose-100 text-rose-700 border-rose-300 font-semibold' },
}

export function getPriorityLabel(priority: TaskPriorityKey): string {
  switch (priority) {
    case 'low':
      return t('priorityLow')
    case 'medium':
      return t('priorityMedium')
    case 'high':
      return t('priorityHigh')
    case 'urgent':
      return t('priorityUrgent')
  }
}

export function formatElapsed(isoStart?: string | null, nowMs = Date.now()): string {
  if (!isoStart) return ''
  const start = Date.parse(isoStart)
  if (Number.isNaN(start)) return ''
  const sec = Math.max(0, Math.floor((nowMs - start) / 1000))
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  const remSec = sec % 60
  if (min < 60) return `${min}m ${remSec}s`
  const hr = Math.floor(min / 60)
  const remMin = min % 60
  return `${hr}h ${remMin}m`
}

export function formatRelativeTime(iso?: string | null, nowMs = Date.now()): string {
  if (!iso) return '—'
  const ts = Date.parse(iso)
  if (Number.isNaN(ts)) return '—'
  const diffSec = Math.floor((nowMs - ts) / 1000)
  if (diffSec < 10) return t('timeJustNow')
  if (diffSec < 60) return t('timeSecAgo', { n: diffSec })
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return t('timeMinAgo', { n: diffMin })
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return t('timeHrAgo', { n: diffHr })
  const diffDay = Math.floor(diffHr / 24)
  return t('timeDayAgo', { n: diffDay })
}

export function formatProgress(progressPercent: number | null | undefined, progressStatus?: string): string {
  if (progressStatus === 'unknown' || progressPercent === null || progressPercent === undefined) {
    return t('unknown')
  }
  return `${Math.round(progressPercent)}%`
}

export type ModelOptionValue = string

export function getModelOptions(
  dynamicModels?: { id: string; label: string; available?: boolean }[]
): { value: string; label: string }[] {
  if (dynamicModels && dynamicModels.length > 0) {
    return dynamicModels.map((m) => ({
      value: m.id,
      label: m.id === 'auto' ? t('modelAuto') : m.label,
    }))
  }
  return [
    { value: 'auto', label: t('modelAuto') },
    { value: 'pro', label: t('modelPro') },
    { value: 'flash', label: t('modelFlash') },
    { value: 'flash_lite', label: t('modelFlashLite') },
  ]
}

export function getModelLabel(model?: string | null): string {
  if (!model || model === 'auto') return t('modelAuto')
  if (model === 'pro') return t('modelPro')
  if (model === 'flash') return t('modelFlash')
  if (model === 'flash_lite') return t('modelFlashLite')
  return model
}


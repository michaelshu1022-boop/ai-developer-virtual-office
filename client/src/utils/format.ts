export type AgentStatusKey = 'working' | 'thinking' | 'waiting' | 'completed' | 'error' | 'offline'
export type ConnectionModeKey = 'connected_real' | 'spawned_real' | 'simulated'
export type TaskStatusKey = 'pending' | 'in_progress' | 'review' | 'completed' | 'failed'
export type TaskPriorityKey = 'low' | 'medium' | 'high' | 'urgent'

export const AGENT_STATUS_META: Record<
  AgentStatusKey,
  { label: string; color: string; bg: string; dot: string; hex: number }
> = {
  working: {
    label: 'Working',
    color: 'text-emerald-700',
    bg: 'bg-emerald-100/90 border-emerald-300/80',
    dot: 'bg-emerald-500',
    hex: 0x10b981,
  },
  thinking: {
    label: 'Thinking',
    color: 'text-amber-700',
    bg: 'bg-amber-100/90 border-amber-300/80',
    dot: 'bg-amber-500',
    hex: 0xf59e0b,
  },
  waiting: {
    label: 'Waiting',
    color: 'text-sky-700',
    bg: 'bg-sky-100/90 border-sky-300/80',
    dot: 'bg-sky-500',
    hex: 0x0ea5e9,
  },
  completed: {
    label: 'Completed',
    color: 'text-teal-700',
    bg: 'bg-teal-100/90 border-teal-300/80',
    dot: 'bg-teal-500',
    hex: 0x14b8a6,
  },
  error: {
    label: 'Error',
    color: 'text-rose-700',
    bg: 'bg-rose-100/90 border-rose-300/80',
    dot: 'bg-rose-500',
    hex: 0xf43f5e,
  },
  offline: {
    label: 'Offline',
    color: 'text-slate-600',
    bg: 'bg-slate-200/90 border-slate-300/80',
    dot: 'bg-slate-400',
    hex: 0x94a3b8,
  },
}

export const CONNECTION_MODE_META: Record<
  ConnectionModeKey,
  { label: string; shortLabel: string; badgeClass: string; tooltip: string }
> = {
  connected_real: {
    label: 'Connected Real',
    shortLabel: 'Real Connected',
    badgeClass: 'bg-emerald-600 text-white border-emerald-700',
    tooltip: 'Connected directly to a live Antigravity / desktop agent session',
  },
  spawned_real: {
    label: 'Spawned Real',
    shortLabel: 'Spawned',
    badgeClass: 'bg-blue-600 text-white border-blue-700',
    tooltip: 'Real local CLI process spawned in the project working directory',
  },
  simulated: {
    label: 'Simulated',
    shortLabel: 'Simulated',
    badgeClass: 'bg-slate-600 text-white border-slate-700',
    tooltip: 'Simulated agent runtime (no live external agent process connected)',
  },
}

export const TASK_STATUS_META: Record<
  TaskStatusKey,
  { label: string; badgeClass: string; headerColor: string }
> = {
  pending: {
    label: 'Pending',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
    headerColor: '#64748b',
  },
  in_progress: {
    label: 'In Progress',
    badgeClass: 'bg-blue-100 text-blue-700 border-blue-300',
    headerColor: '#2563eb',
  },
  review: {
    label: 'Review',
    badgeClass: 'bg-amber-100 text-amber-700 border-amber-300',
    headerColor: '#d97706',
  },
  completed: {
    label: 'Completed',
    badgeClass: 'bg-emerald-100 text-emerald-700 border-emerald-300',
    headerColor: '#059669',
  },
  failed: {
    label: 'Failed',
    badgeClass: 'bg-rose-100 text-rose-700 border-rose-300',
    headerColor: '#e11d48',
  },
}

export const PRIORITY_META: Record<TaskPriorityKey, { label: string; badgeClass: string }> = {
  low: { label: 'Low', badgeClass: 'bg-slate-100 text-slate-600 border-slate-200' },
  medium: { label: 'Medium', badgeClass: 'bg-sky-100 text-sky-700 border-sky-200' },
  high: { label: 'High', badgeClass: 'bg-amber-100 text-amber-800 border-amber-200' },
  urgent: { label: 'Urgent', badgeClass: 'bg-rose-100 text-rose-700 border-rose-300 font-semibold' },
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
  if (diffSec < 10) return 'just now'
  if (diffSec < 60) return `${diffSec}s ago`
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDay = Math.floor(diffHr / 24)
  return `${diffDay}d ago`
}

export function formatProgress(progressPercent: number | null | undefined, progressStatus?: string): string {
  if (progressStatus === 'unknown' || progressPercent === null || progressPercent === undefined) {
    return 'Unknown'
  }
  return `${Math.round(progressPercent)}%`
}

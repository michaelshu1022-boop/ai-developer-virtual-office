import type {
  Agent,
  MeetingSession,
  OfficeOverview,
  Project,
  Task,
} from '@shared/types'

export type ZoneId = 'main_office' | 'pm_office' | 'meeting_room' | 'task_board' | 'lounge'

export type PerfMode = 'balanced' | 'eco'

export type InteractableKind =
  | 'project'
  | 'agent'
  | 'pm_office'
  | 'meeting_room'
  | 'task_board'
  | 'starter_pod'

export interface InteractableInfo {
  kind: InteractableKind
  id: string
  label: string
  position: { x: number; y: number; z: number }
}

export interface AABB {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  label?: string
}

export interface TeleportSpot {
  id: string
  label: string
  position: { x: number; z: number }
  yaw: number
}

export interface OfficeWorldData {
  projects: Project[]
  agents: Agent[]
  tasks: Task[]
  meetings: MeetingSession[]
  overview: OfficeOverview
}

export interface OfficeEngineCallbacks {
  onInspect: (kind: InteractableKind, id: string) => void
  onNearestInteractableChange: (info: InteractableInfo | null) => void
  onPointerLockChange?: (locked: boolean) => void
}

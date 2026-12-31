import type { TeleportSpot, ZoneId } from './types'

// Office world bounds: X in [-20, 20] (40m wide), Z in [-16, 16] (32m deep)
export const OFFICE_BOUNDS = {
  minX: -19.2,
  maxX: 19.2,
  minZ: -15.2,
  maxZ: 15.2,
  wallHeight: 4.8,
}

export const ZONE_TELEPORTS: Record<ZoneId, TeleportSpot> = {
  main_office: {
    id: 'main_office',
    label: 'Main Office',
    position: { x: -2.0, z: 7.4 },
    yaw: Math.PI, // looking North over all 12 project workstation pods & Task Board with camera strictly inside South wall
  },
  pm_office: {
    id: 'pm_office',
    label: 'PM Office',
    position: { x: 12.2, z: -8.6 },
    yaw: 2.28, // faces NE into PM Office: frames walnut L-desk + live Executive Overview Wall Screen with zero glass obstruction
  },
  meeting_room: {
    id: 'meeting_room',
    label: 'Meeting Room',
    position: { x: 10.2, z: 7.8 },
    yaw: Math.PI * 0.5, // faces East through open doorway: frames oval conference table + live Presentation Whiteboard
  },
  task_board: {
    id: 'task_board',
    label: 'Task Board',
    position: { x: 1.5, z: -10.5 },
    yaw: Math.PI,
  },
  lounge: {
    id: 'lounge',
    label: 'Coffee Lounge',
    position: { x: -12.5, z: 9.2 },
    yaw: 0.4,
  },
}

// Pod slot layout in Main Office (X: -17.5..4.2, Z: -8.6..5.4)
// Spacious 4-column × 3-row grid (12 primary slots) with 2.25m walking aisles & zero Coffee Lounge overlap!
export interface PodSlotCoord {
  x: number
  z: number
  facingYaw: number
}

export function getProjectPodCoord(slotIndex: number): PodSlotCoord {
  const cols = 4
  if (slotIndex < 12) {
    const col = slotIndex % cols
    const row = Math.floor(slotIndex / cols)
    const startX = -15.8
    const spacingX = 6.0
    const startZ = -7.6
    const spacingZ = 6.0

    return {
      x: startX + col * spacingX,
      z: startZ + row * spacingZ,
      facingYaw: 0, // desk faces +Z so visitors see monitors, signboard & agent clearly
    }
  }

  // Overflow slots (12+) placed cleanly in South-Central open area (clear of Coffee Lounge X < -10 & Meeting Room X >= 8)
  const extra = slotIndex - 12
  const extraCol = extra % 3
  const extraRow = Math.floor(extra / 3)
  return {
    x: -7.6 + extraCol * 5.6,
    z: 9.8 + extraRow * 3.8,
    facingYaw: 0,
  }
}

// Meeting Room oval table center and 8 seat coordinates
export const MEETING_TABLE_CENTER = { x: 13.5, z: 7.8 }

export function getMeetingSeatCoord(index: number, total: number): { x: number; z: number; yaw: number } {
  const count = Math.max(1, Math.min(total, 8))
  const angle = (index / count) * Math.PI * 2 + Math.PI * 0.5
  const rx = 2.65
  const rz = 3.55
  const x = MEETING_TABLE_CENTER.x + Math.cos(angle) * rx
  const z = MEETING_TABLE_CENTER.z + Math.sin(angle) * rz
  const yaw = Math.atan2(MEETING_TABLE_CENTER.x - x, MEETING_TABLE_CENTER.z - z)
  return { x, z, yaw }
}

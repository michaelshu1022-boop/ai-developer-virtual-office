import * as THREE from 'three'
import type { MeetingSession, OfficeOverview, Project, Task, TaskStatus } from '@shared/types'
import { formatProgress } from '@/utils/format'

const UI_FONT = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif'

/** Pixel-accurate text truncation so both Latin & wide CJK titles never overflow signs */
function truncateToWidth(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  const ellipsis = '…'
  const ellW = ctx.measureText(ellipsis).width
  let end = text.length
  while (end > 1 && ctx.measureText(text.slice(0, end)).width + ellW > maxWidth) {
    end -= 1
  }
  return text.slice(0, end).trimEnd() + ellipsis
}

function createCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  return [canvas, ctx]
}

function finalizeColorTexture(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  if (repeatX > 1 || repeatY > 1) {
    tex.wrapS = THREE.RepeatWrapping
    tex.wrapT = THREE.RepeatWrapping
    tex.repeat.set(repeatX, repeatY)
  }
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}

/** Warm oak wood plank texture for Main Office & Lounge */
export function createWoodFloorTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = createCanvas(512, 512)
  ctx.fillStyle = '#e5cfa9'
  ctx.fillRect(0, 0, 512, 512)

  const plankH = 64
  const shades = ['#e8d4b2', '#dfc69c', '#e6cfa7', '#d8bd91', '#ebd8b8']

  for (let row = 0; row < 8; row++) {
    const y = row * plankH
    const offset = (row % 2) * 128
    for (let col = -1; col < 3; col++) {
      const x = col * 256 + offset
      ctx.fillStyle = shades[(row * 3 + col + 4) % shades.length]
      ctx.fillRect(x, y, 255, plankH - 2)

      // Subtle wood grain lines
      ctx.strokeStyle = 'rgba(138, 102, 58, 0.08)'
      ctx.lineWidth = 1.5
      for (let g = 0; g < 5; g++) {
        ctx.beginPath()
        ctx.moveTo(x + 4, y + 10 + g * 11)
        ctx.bezierCurveTo(
          x + 80,
          y + 8 + g * 11 + (g % 2 ? 3 : -3),
          x + 170,
          y + 12 + g * 11 - (g % 2 ? 2 : -2),
          x + 250,
          y + 10 + g * 11
        )
        ctx.stroke()
      }

      // Plank seams
      ctx.strokeStyle = 'rgba(120, 88, 52, 0.16)'
      ctx.lineWidth = 2
      ctx.strokeRect(x, y, 256, plankH)
    }
  }
  return finalizeColorTexture(canvas, 8, 6)
}

/** Light architectural tile texture for hallway, PM Office, Meeting Room */
export function createLightTileTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = createCanvas(256, 256)
  ctx.fillStyle = '#eff3f7'
  ctx.fillRect(0, 0, 256, 256)

  const tile = 128
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 2; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#f4f7fa' : '#eaeff5'
      ctx.fillRect(c * tile + 2, r * tile + 2, tile - 4, tile - 4)
    }
  }
  ctx.strokeStyle = '#d8e0ea'
  ctx.lineWidth = 2
  ctx.strokeRect(0, 0, 256, 256)
  ctx.beginPath()
  ctx.moveTo(128, 0)
  ctx.lineTo(128, 256)
  ctx.moveTo(0, 128)
  ctx.lineTo(256, 128)
  ctx.stroke()

  return finalizeColorTexture(canvas, 10, 8)
}

/** Soft radial blob texture for contact shadows (grounded game feel) */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = createCanvas(128, 128)
  const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 60)
  grad.addColorStop(0, 'rgba(20, 30, 48, 0.34)')
  grad.addColorStop(0.55, 'rgba(20, 30, 48, 0.14)')
  grad.addColorStop(1, 'rgba(20, 30, 48, 0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 128, 128)
  const tex = new THREE.CanvasTexture(canvas)
  tex.needsUpdate = true
  return tex
}

/** Stylized bright daylight sky gradient for the sky dome */
export function createDaylightSkyTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = createCanvas(512, 256)
  const grad = ctx.createLinearGradient(0, 0, 0, 256)
  grad.addColorStop(0, '#5ba7e8')
  grad.addColorStop(0.42, '#99cef6')
  grad.addColorStop(0.68, '#dff0fd')
  grad.addColorStop(0.84, '#fff4e3')
  grad.addColorStop(1, '#e8eef5')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 512, 256)

  // Soft stylized clouds
  ctx.fillStyle = 'rgba(255, 255, 255, 0.65)'
  const clouds = [
    [90, 86, 46, 16],
    [130, 80, 34, 14],
    [290, 72, 58, 18],
    [340, 78, 38, 13],
    [435, 98, 44, 14],
  ]
  for (const [cx, cy, rx, ry] of clouds) {
    ctx.beginPath()
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
    ctx.fill()
  }
  return finalizeColorTexture(canvas)
}

/** Glowing stylized IDE code screen for workstation monitors */
export function createMonitorCodeTexture(accentHex = '#38bdf8', projectName = 'Workspace'): THREE.CanvasTexture {
  const [canvas, ctx] = createCanvas(512, 320)
  ctx.fillStyle = '#0f172a'
  ctx.fillRect(0, 0, 512, 320)

  // Top title bar
  ctx.fillStyle = '#1e293b'
  ctx.fillRect(0, 0, 512, 34)
  ctx.fillStyle = '#f87171'
  ctx.beginPath(); ctx.arc(18, 17, 5, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#fbbf24'
  ctx.beginPath(); ctx.arc(34, 17, 5, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = '#34d399'
  ctx.beginPath(); ctx.arc(50, 17, 5, 0, Math.PI * 2); ctx.fill()

  ctx.fillStyle = '#cbd5e1'
  ctx.font = '600 14px -apple-system, sans-serif'
  ctx.fillText(projectName.slice(0, 28), 72, 22)

  // Sidebar
  ctx.fillStyle = '#131d33'
  ctx.fillRect(0, 34, 96, 286)
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i === 1 ? accentHex : '#334155'
    ctx.fillRect(14, 52 + i * 24, 58 - (i % 3) * 10, 9)
  }

  // Stylized syntax-highlighted code lines
  const palette = [accentHex, '#a78bfa', '#34d399', '#fbbf24', '#94a3b8', '#e2e8f0']
  for (let row = 0; row < 12; row++) {
    const y = 52 + row * 21
    const indent = (row % 4 === 1 || row % 4 === 2) ? 26 : 0
    let x = 114 + indent
    const segs = 2 + (row % 3)
    for (let s = 0; s < segs; s++) {
      const w = 36 + ((row * 29 + s * 41) % 76)
      ctx.fillStyle = palette[(row + s) % palette.length]
      ctx.fillRect(x, y, Math.min(w, 494 - x), 8)
      x += w + 10
      if (x > 460) break
    }
  }

  // Bottom status strip
  ctx.fillStyle = accentHex
  ctx.fillRect(0, 304, 512, 16)

  return finalizeColorTexture(canvas)
}

/** Elevated Project Pod Signboard texture */
export function drawProjectSignCanvas(
  canvas: HTMLCanvasElement,
  project: Project | null,
  accentHex = '#0284c7'
) {
  const ctx = canvas.getContext('2d')!
  const w = canvas.width
  const h = canvas.height
  ctx.clearRect(0, 0, w, h)

  // Clean rounded card background
  ctx.fillStyle = '#ffffff'
  roundRect(ctx, 8, 8, w - 16, h - 16, 22)
  ctx.fill()

  ctx.lineWidth = 6
  ctx.strokeStyle = accentHex
  roundRect(ctx, 8, 8, w - 16, h - 16, 22)
  ctx.stroke()

  // Left accent bar
  ctx.fillStyle = accentHex
  roundRect(ctx, 20, 24, 14, h - 48, 7)
  ctx.fill()

  if (!project) {
    ctx.fillStyle = '#0f172a'
    ctx.font = `700 36px ${UI_FONT}`
    ctx.fillText('Configure Scan Root', 52, 74)
    ctx.fillStyle = '#475569'
    ctx.font = `500 22px ${UI_FONT}`
    ctx.fillText('Click desk or press [E] to scan local & Antigravity repos', 52, 118)
    return
  }

  const isAntigravity = project.source === 'antigravity' || Boolean(project.antigravityProjectId)

  // Project name (CJK-safe pixel-width truncation)
  ctx.fillStyle = '#0f172a'
  ctx.font = `700 34px ${UI_FONT}`
  const maxTitleW = isAntigravity ? w - 340 : w - 255
  const title = truncateToWidth(ctx, project.name, maxTitleW)
  ctx.fillText(title, 52, 68)

  // Antigravity source pill badge if linked to Antigravity
  if (isAntigravity) {
    const agyX = w - 275
    ctx.fillStyle = '#eef2ff'
    roundRect(ctx, agyX, 34, 82, 42, 10)
    ctx.fill()
    ctx.strokeStyle = '#818cf8'
    ctx.lineWidth = 2
    roundRect(ctx, agyX, 34, 82, 42, 10)
    ctx.stroke()

    ctx.fillStyle = '#4338ca'
    ctx.font = `700 20px ${UI_FONT}`
    ctx.textAlign = 'center'
    ctx.fillText('AGY', agyX + 41, 62)
    ctx.textAlign = 'left'
  }

  // Tech stack + branch
  const tech = project.techStack.slice(0, 3).join(' · ') || (isAntigravity ? 'Antigravity' : 'Local Repo')
  const branch = project.gitBranch ? `⎇ ${project.gitBranch}` : ''
  ctx.fillStyle = '#475569'
  ctx.font = `500 21px ${UI_FONT}`
  const subText = truncateToWidth(ctx, `${tech}${branch ? '  ' + branch : ''}`, w - 255)
  ctx.fillText(subText, 52, 116)

  // Progress badge on right
  const progLabel = formatProgress(project.progressPercent, project.progressStatus)
  ctx.fillStyle = project.progressStatus === 'unknown' ? '#e2e8f0' : '#dcfce7'
  roundRect(ctx, w - 180, 34, 150, 52, 14)
  ctx.fill()

  ctx.fillStyle = project.progressStatus === 'unknown' ? '#475569' : '#15803d'
  ctx.font = `700 24px ${UI_FONT}`
  ctx.textAlign = 'center'
  ctx.fillText(progLabel, w - 105, 68)
  ctx.textAlign = 'left'
}

/** Dynamic 3D Kanban Task Board texture */
export function drawTaskBoardCanvas(canvas: HTMLCanvasElement, tasks: Task[], projects: Project[]) {
  const ctx = canvas.getContext('2d')!
  const w = canvas.width
  const h = canvas.height

  // Clean light board background
  ctx.fillStyle = '#f8fafc'
  ctx.fillRect(0, 0, w, h)

  // Header strip
  ctx.fillStyle = '#0f172a'
  ctx.fillRect(0, 0, w, 78)
  ctx.fillStyle = '#ffffff'
  ctx.font = `700 32px ${UI_FONT}`
  ctx.fillText('TASK BOARD — LIVE STUDIO KANBAN', 32, 50)

  ctx.fillStyle = '#94a3b8'
  ctx.font = `500 21px ${UI_FONT}`
  ctx.textAlign = 'right'
  ctx.fillText(`${tasks.length} Total Tasks · Click or press [E] to manage`, w - 32, 48)
  ctx.textAlign = 'left'

  const columns: { key: TaskStatus; label: string; color: string; bg: string }[] = [
    { key: 'pending', label: 'PENDING', color: '#475569', bg: '#e2e8f0' },
    { key: 'in_progress', label: 'IN PROGRESS', color: '#1d4ed8', bg: '#dbeafe' },
    { key: 'review', label: 'REVIEW', color: '#b45309', bg: '#fef3c7' },
    { key: 'completed', label: 'COMPLETED', color: '#047857', bg: '#d1fae5' },
    { key: 'failed', label: 'FAILED', color: '#be123c', bg: '#ffe4e6' },
  ]

  const projectMap = new Map(projects.map((p) => [p.id, p.name]))
  const pad = 18
  const colW = (w - pad * 6) / 5
  const topY = 96
  const colH = h - topY - 22

  // Sort newest first so newly dispatched tasks always appear at the top of their column
  const sortedTasks = [...tasks].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))

  columns.forEach((col, i) => {
    const x = pad + i * (colW + pad)
    // Column background
    ctx.fillStyle = '#eef2f6'
    roundRect(ctx, x, topY, colW, colH, 14)
    ctx.fill()

    // Column header pill
    const colTasks = sortedTasks.filter((t) => t.status === col.key)
    ctx.fillStyle = col.bg
    roundRect(ctx, x + 10, topY + 10, colW - 20, 44, 10)
    ctx.fill()

    ctx.fillStyle = col.color
    ctx.font = `700 17px ${UI_FONT}`
    ctx.fillText(`${col.label} (${colTasks.length})`, x + 22, topY + 38)

    // Render top 4 cards per column with CJK-safe pixel-width truncation
    const visible = colTasks.slice(0, 4)
    visible.forEach((task, idx) => {
      const cy = topY + 66 + idx * 96
      ctx.fillStyle = '#ffffff'
      roundRect(ctx, x + 10, cy, colW - 20, 84, 10)
      ctx.fill()

      ctx.fillStyle = col.color
      ctx.fillRect(x + 10, cy + 12, 5, 60)

      ctx.fillStyle = '#0f172a'
      ctx.font = `600 16px ${UI_FONT}`
      const tagPrefix =
        task.dispatchMode === 'current_session_inbox'
          ? '[队列] '
          : task.externalSessionId
            ? '[AGY] '
            : ''
      const title = truncateToWidth(ctx, `${tagPrefix}${task.title || '(Untitled Task)'}`, colW - 44)
      ctx.fillText(title, x + 24, cy + 34)

      ctx.fillStyle = '#64748b'
      ctx.font = `500 13px ${UI_FONT}`
      const proj = projectMap.get(task.projectId) ?? 'Studio'
      const meta = truncateToWidth(ctx, `${proj} · ${task.priority.toUpperCase()}`, colW - 44)
      ctx.fillText(meta, x + 24, cy + 62)
    })

    if (colTasks.length === 0) {
      ctx.fillStyle = '#94a3b8'
      ctx.font = `italic 15px ${UI_FONT}`
      ctx.fillText('No tasks', x + 22, topY + 96)
    } else if (colTasks.length > 4) {
      ctx.fillStyle = '#64748b'
      ctx.font = `600 14px ${UI_FONT}`
      ctx.fillText(`+${colTasks.length - 4} more…`, x + 20, topY + colH - 16)
    }
  })
}

/** Dynamic Project Manager Executive Wall Screen texture */
export function drawPmOverviewCanvas(
  canvas: HTMLCanvasElement,
  overview: OfficeOverview,
  projects: Project[]
) {
  const ctx = canvas.getContext('2d')!
  const w = canvas.width
  const h = canvas.height

  ctx.fillStyle = '#0f172a'
  ctx.fillRect(0, 0, w, h)

  // Header
  ctx.fillStyle = '#1e293b'
  ctx.fillRect(0, 0, w, 74)
  ctx.fillStyle = '#38bdf8'
  ctx.fillRect(0, 70, w, 4)

  ctx.fillStyle = '#f8fafc'
  ctx.font = '700 30px -apple-system, sans-serif'
  ctx.fillText('EXECUTIVE STUDIO OVERVIEW', 28, 48)

  // 4 KPI tiles
  const kpis = [
    { label: 'PROJECTS', value: String(overview.totalProjects), color: '#38bdf8' },
    { label: 'AGENTS ONLINE', value: `${overview.onlineAgents}/${overview.totalAgents}`, color: '#34d399' },
    {
      label: 'ACTIVE TASKS',
      value: String((overview.tasksByStatus.in_progress ?? 0) + (overview.tasksByStatus.review ?? 0)),
      color: '#fbbf24',
    },
    { label: 'ALERTS', value: String(overview.alerts.length + overview.errorAgents), color: '#fb7185' },
  ]

  const cardW = (w - 28 * 5) / 4
  kpis.forEach((k, i) => {
    const x = 28 + i * (cardW + 28)
    ctx.fillStyle = '#1e293b'
    roundRect(ctx, x, 96, cardW, 118, 14)
    ctx.fill()

    ctx.fillStyle = '#94a3b8'
    ctx.font = '600 16px -apple-system, sans-serif'
    ctx.fillText(k.label, x + 18, 130)

    ctx.fillStyle = k.color
    ctx.font = '700 44px -apple-system, sans-serif'
    ctx.fillText(k.value, x + 18, 188)
  })

  // Project roster summary
  ctx.fillStyle = '#cbd5e1'
  ctx.font = '700 20px -apple-system, sans-serif'
  ctx.fillText('ACTIVE WORKSTATIONS', 28, 254)

  const list = projects.slice(0, 5)
  list.forEach((p, idx) => {
    const y = 274 + idx * 42
    ctx.fillStyle = '#172338'
    roundRect(ctx, 28, y, w - 56, 34, 8)
    ctx.fill()

    ctx.fillStyle = '#f8fafc'
    ctx.font = `600 18px ${UI_FONT}`
    ctx.fillText(truncateToWidth(ctx, p.name, w - 340), 44, y + 23)

    ctx.fillStyle = '#94a3b8'
    ctx.font = '500 16px -apple-system, sans-serif'
    ctx.fillText(p.stage.toUpperCase(), w - 260, y + 23)

    ctx.fillStyle = p.progressStatus === 'unknown' ? '#94a3b8' : '#34d399'
    ctx.textAlign = 'right'
    ctx.fillText(formatProgress(p.progressPercent, p.progressStatus), w - 44, y + 23)
    ctx.textAlign = 'left'
  })

  if (list.length === 0) {
    ctx.fillStyle = '#64748b'
    ctx.font = '500 20px -apple-system, sans-serif'
    ctx.fillText('No projects scanned yet — Click desk to configure scan roots.', 28, 306)
  }
}

/** Dynamic Meeting Room Presentation Screen */
export function drawMeetingScreenCanvas(
  canvas: HTMLCanvasElement,
  activeMeetings: MeetingSession[]
) {
  const ctx = canvas.getContext('2d')!
  const w = canvas.width
  const h = canvas.height

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h)

  ctx.fillStyle = '#0284c7'
  ctx.fillRect(0, 0, w, 68)
  ctx.fillStyle = '#ffffff'
  ctx.font = '700 28px -apple-system, sans-serif'
  ctx.fillText('AGENT COLLABORATION ROOM', 26, 44)

  const current = activeMeetings[0]
  if (!current) {
    ctx.fillStyle = '#334155'
    ctx.font = '700 32px -apple-system, sans-serif'
    ctx.fillText('Room Ready for Multi-Agent Sync', 28, 152)

    ctx.fillStyle = '#64748b'
    ctx.font = '500 22px -apple-system, sans-serif'
    ctx.fillText('Dispatch a task with sub-tasks to gather lead', 28, 204)
    ctx.fillText('and sub-agents around the conference table.', 28, 238)

    // Simple decorative architecture diagram on whiteboard
    ctx.strokeStyle = '#bae6fd'
    ctx.lineWidth = 4
    roundRect(ctx, 28, 284, 180, 74, 12); ctx.stroke()
    roundRect(ctx, 280, 284, 180, 74, 12); ctx.stroke()
    roundRect(ctx, 532, 284, 180, 74, 12); ctx.stroke()
    ctx.fillStyle = '#0369a1'
    ctx.font = '600 18px -apple-system, sans-serif'
    ctx.fillText('Lead Agent', 68, 327)
    ctx.fillText('Sub-Tasks', 326, 327)
    ctx.fillText('Live Merge', 574, 327)
    return
  }

  ctx.fillStyle = '#0f172a'
  ctx.font = '700 32px -apple-system, sans-serif'
  ctx.fillText(current.title.slice(0, 34), 28, 132)

  ctx.fillStyle = '#dcfce7'
  roundRect(ctx, 28, 154, 240, 44, 10)
  ctx.fill()
  ctx.fillStyle = '#15803d'
  ctx.font = '700 20px -apple-system, sans-serif'
  ctx.fillText(`STAGE: ${current.stage.toUpperCase()}`, 44, 183)

  ctx.fillStyle = '#475569'
  ctx.font = '600 22px -apple-system, sans-serif'
  ctx.fillText(`Participants: 1 Lead + ${current.subAgentIds.length} Sub-Agent(s)`, 28, 244)

  if (activeMeetings.length > 1) {
    ctx.fillStyle = '#0284c7'
    ctx.font = '500 19px -apple-system, sans-serif'
    ctx.fillText(`+ ${activeMeetings.length - 1} other active session(s)`, 28, 290)
  }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

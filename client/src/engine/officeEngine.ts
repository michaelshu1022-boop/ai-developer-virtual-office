import * as THREE from 'three'
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js'
import type { Agent, MeetingSession, Project } from '@shared/types'
import {
  AGENT_STATUS_META,
  formatElapsed,
} from '@/utils/format'
import { t } from '@/i18n'
import {
  animateAgentRig,
  animatePlayerRig,
  createCharacterRig,
  type CharacterRig,
} from './characterBuilder'
import { buildStaticOffice, type StaticOfficeBuildResult } from './officeBuilder'
import {
  getMeetingSeatCoord,
  getProjectPodCoord,
  MEETING_TABLE_CENTER,
  OFFICE_BOUNDS,
  ZONE_TELEPORTS,
} from './officeLayout'
import {
  drawMeetingScreenCanvas,
  drawPmOverviewCanvas,
  drawProjectSignCanvas,
  drawTaskBoardCanvas,
  getPooledMonitorCodeTexture,
} from './textures'
import type {
  AABB,
  InteractableInfo,
  OfficeEngineCallbacks,
  OfficeWorldData,
  PerfMode,
  ZoneId,
} from './types'
import { soundEngine } from './soundEngine'

interface ProjectPodEntity {
  projectId: string
  slotIndex: number
  group: THREE.Group
  collider: AABB
  pickables: THREE.Object3D[]
  interactable: InteractableInfo
  signCanvas: HTMLCanvasElement
  signTexture: THREE.CanvasTexture
  monitorMaterials: THREE.MeshStandardMaterial[]
  pylonFillMesh: THREE.Mesh
  pylonFillMat: THREE.MeshStandardMaterial
  seatWorldPos: THREE.Vector3
  deskWorldPos: THREE.Vector3
}

type BadgeLodMode = 'full' | 'compact' | 'hidden'

interface AgentEntity {
  agentId: string
  rig: CharacterRig
  seed: number
  labelObject: CSS2DObject
  labelEl: HTMLDivElement
  lodMode: BadgeLodMode
  isHovered: boolean
  pickHitbox: THREE.Mesh
  interactable: InteractableInfo
  currentPos: THREE.Vector3
  targetPos: THREE.Vector3
  targetYaw: number
  isSeated: boolean
  data: Agent
}

interface MeetingArcVisual {
  line: THREE.Line
  pulseDot: THREE.Mesh
  curve: THREE.QuadraticBezierCurve3
}

const POD_ACCENTS = ['#0284c7', '#10b981', '#8b5cf6', '#f59e0b', '#ec4899', '#14b8a6', '#6366f1']

function sharedGeo<T extends THREE.BufferGeometry>(g: T): T {
  g.userData.shared = true
  return g
}

function sharedMat<T extends THREE.Material>(m: T): T {
  m.userData.shared = true
  return m
}

// Pooled geometries & static materials shared across ALL 12+ Project Workstation Pods & Agents!
const SHARED_POD_GEO = {
  podMat: sharedGeo(new THREE.PlaneGeometry(4.4, 3.4)),
  deskTop: sharedGeo(new THREE.BoxGeometry(2.8, 0.09, 1.15)),
  deskLeg: sharedGeo(new THREE.BoxGeometry(0.08, 0.74, 0.08)),
  monStand: sharedGeo(new THREE.BoxGeometry(0.08, 0.32, 0.08)),
  monBezel: sharedGeo(new THREE.BoxGeometry(0.98, 0.58, 0.06)),
  monScreen: sharedGeo(new THREE.PlaneGeometry(0.91, 0.51)),
  kb: sharedGeo(new THREE.BoxGeometry(0.62, 0.03, 0.22)),
  mouse: sharedGeo(new THREE.BoxGeometry(0.09, 0.03, 0.14)),
  deskMug: sharedGeo(new THREE.CylinderGeometry(0.06, 0.052, 0.12, 8)),
  notebook: sharedGeo(new THREE.BoxGeometry(0.28, 0.024, 0.36)),
  pen: sharedGeo(new THREE.CylinderGeometry(0.01, 0.01, 0.22, 6)),
  lampBase: sharedGeo(new THREE.CylinderGeometry(0.11, 0.13, 0.04, 8)),
  lampStem: sharedGeo(new THREE.CylinderGeometry(0.02, 0.02, 0.42, 6)),
  lampShade: sharedGeo(new THREE.ConeGeometry(0.14, 0.16, 8)),
  miniPot: sharedGeo(new THREE.CylinderGeometry(0.09, 0.07, 0.14, 8)),
  miniLeaf: sharedGeo(new THREE.DodecahedronGeometry(0.12, 0)),
  chairSeat: sharedGeo(new THREE.BoxGeometry(0.56, 0.09, 0.54)),
  chairBack: sharedGeo(new THREE.BoxGeometry(0.54, 0.62, 0.08)),
  chairStem: sharedGeo(new THREE.CylinderGeometry(0.05, 0.22, 0.44, 8)),
  signBoard: sharedGeo(new THREE.BoxGeometry(3.25, 0.72, 0.08)),
  signPost: sharedGeo(new THREE.CylinderGeometry(0.035, 0.035, 2.95, 6)),
  pylonBase: sharedGeo(new THREE.CylinderGeometry(0.24, 0.28, 0.14, 10)),
  pylonShell: sharedGeo(new THREE.CylinderGeometry(0.18, 0.18, 1.65, 10)),
  pylonFill: sharedGeo(new THREE.CylinderGeometry(0.13, 0.13, 1.5, 10)),
  agentHitbox: sharedGeo(new THREE.CylinderGeometry(0.45, 0.45, 1.75, 8)),
  pulseDot: sharedGeo(new THREE.SphereGeometry(0.085, 8, 8)),
}

const SHARED_POD_MAT = {
  deskTop: sharedMat(new THREE.MeshStandardMaterial({ color: 0xf6efe4, roughness: 0.55 })),
  leg: sharedMat(new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.35 })),
  bezel: sharedMat(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.4 })),
  notebook: sharedMat(new THREE.MeshStandardMaterial({ color: 0xfef9c3, roughness: 0.85 })),
  pen: sharedMat(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4 })),
  miniPot: sharedMat(new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.7 })),
  miniLeaf: sharedMat(new THREE.MeshStandardMaterial({ color: 0x10b981, roughness: 0.75 })),
  chairSeat: sharedMat(new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.7 })),
  pylonShell: sharedMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xe2e8f0,
      transparent: true,
      opacity: 0.34,
      roughness: 0.15,
    })
  ),
  agentHitbox: sharedMat(new THREE.MeshBasicMaterial({ visible: false })),
  pulseDot: sharedMat(new THREE.MeshBasicMaterial({ color: 0x38bdf8 })),
}

const ACCENT_POD_MATS = new Map<
  string,
  { carpet: THREE.MeshStandardMaterial; mug: THREE.MeshStandardMaterial; lamp: THREE.MeshStandardMaterial; chairBack: THREE.MeshStandardMaterial }
>()

function getPooledAccentMats(accentHex: string) {
  let entry = ACCENT_POD_MATS.get(accentHex)
  if (!entry) {
    const matColor = new THREE.Color(accentHex).lerp(new THREE.Color(0xffffff), 0.84)
    entry = {
      carpet: sharedMat(new THREE.MeshStandardMaterial({ color: matColor, roughness: 0.94 })),
      mug: sharedMat(new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.35 })),
      lamp: sharedMat(
        new THREE.MeshStandardMaterial({
          color: accentHex,
          emissive: accentHex,
          emissiveIntensity: 0.25,
          roughness: 0.4,
        })
      ),
      chairBack: sharedMat(new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.65 })),
    }
    ACCENT_POD_MATS.set(accentHex, entry)
  }
  return entry
}

export class OfficeEngine {
  private container: HTMLElement
  private callbacks: OfficeEngineCallbacks

  private renderer: THREE.WebGLRenderer
  private labelRenderer: CSS2DRenderer
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private sunLight: THREE.DirectionalLight
  private perfMode: PerfMode = 'balanced'

  private staticOffice: StaticOfficeBuildResult
  private dynamicPodsGroup = new THREE.Group()
  private dynamicAgentsGroup = new THREE.Group()
  private meetingArcsGroup = new THREE.Group()

  private pods = new Map<string, ProjectPodEntity>()
  private starterPodGroup: THREE.Group | null = null
  private starterPodPickables: THREE.Object3D[] = []
  private starterPodInteractable: InteractableInfo | null = null

  private agents = new Map<string, AgentEntity>()
  private meetingArcs: MeetingArcVisual[] = []

  // Playable Manager Avatar & Controls
  private playerRig: CharacterRig
  private playerPos = new THREE.Vector3(-2.0, 0, 7.4)
  private playerVelY = 0
  private playerYaw = Math.PI
  private isGrounded = true
  private clickMoveTarget: THREE.Vector3 | null = null
  private moveMarkerRing: THREE.Mesh
  private interactHighlightRing: THREE.Mesh

  // Third-person Camera state
  private cameraYaw = Math.PI
  private cameraPitch = 0.48
  private cameraDistance = 9.2
  private currentCamPos = new THREE.Vector3(-2.0, 5.8, 14.6)
  private currentCamLook = new THREE.Vector3(-2.0, 1.4, 7.4)

  // Input state
  private keys = new Set<string>()
  private isPointerDragging = false
  private pointerMovedDist = 0
  private lastPointerPos = { x: 0, y: 0 }
  private isPointerLocked = false
  private raycaster = new THREE.Raycaster()
  private pointerNdc = new THREE.Vector2()

  // Proximity interactable state
  private nearestInteractable: InteractableInfo | null = null

  // Hoisted scratch vectors (zero per-frame Vector3 allocations!)
  private readonly scratchDesiredPos = new THREE.Vector3()
  private readonly scratchDesiredLook = new THREE.Vector3()
  private readonly scratchPrevCamPos = new THREE.Vector3()
  private readonly scratchPrevCamLook = new THREE.Vector3()

  // Timing & true demand-driven 0fps idle rendering
  private lastFrameMs = performance.now()
  private lastRenderMs = 0
  private elapsedSeconds = 0
  private lastLabelRefreshMs = 0
  private labelsDirty = true
  private needsRender = true
  private windowFocused = true
  private isPaused = false
  private disposed = false

  // Bound event listeners for clean teardown
  private onResizeBound: () => void
  private onVisibilityChangeBound: () => void
  private onWindowBlurBound: () => void
  private onWindowFocusBound: () => void
  private onKeyDownBound: (e: KeyboardEvent) => void
  private onKeyUpBound: (e: KeyboardEvent) => void
  private onPointerDownBound: (e: PointerEvent) => void
  private onPointerMoveBound: (e: PointerEvent) => void
  private onPointerUpBound: (e: PointerEvent) => void
  private onDoubleClickBound: (e: MouseEvent) => void
  private onWheelBound: (e: WheelEvent) => void
  private onContextMenuBound: (e: MouseEvent) => void
  private onPointerLockChangeBound: () => void

  constructor(container: HTMLElement, callbacks: OfficeEngineCallbacks) {
    this.container = container
    this.callbacks = callbacks

    // 1. WebGLRenderer (battery-friendly powerPreference, 1.25x DPR cap in balanced mode, on-demand 1024px PCF shadows)
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'default' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25))
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.06
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.shadowMap.autoUpdate = false
    this.renderer.shadowMap.needsUpdate = true
    this.renderer.domElement.style.display = 'block'
    this.renderer.domElement.style.width = '100%'
    this.renderer.domElement.style.height = '100%'
    container.appendChild(this.renderer.domElement)

    // 2. CSS2DRenderer for crisp HTML badges above agents
    this.labelRenderer = new CSS2DRenderer()
    this.labelRenderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight)
    this.labelRenderer.domElement.style.position = 'absolute'
    this.labelRenderer.domElement.style.top = '0'
    this.labelRenderer.domElement.style.left = '0'
    this.labelRenderer.domElement.style.pointerEvents = 'none'
    this.labelRenderer.domElement.style.zIndex = '10'
    container.appendChild(this.labelRenderer.domElement)

    // 3. Scene & Camera
    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(0xcde5fa)
    this.scene.fog = new THREE.FogExp2(0xdcebf7, 0.008)

    this.camera = new THREE.PerspectiveCamera(
      52,
      (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight),
      0.15,
      260
    )

    // 4. Warm Daylight Tech-Studio Lighting Rig
    const hemi = new THREE.HemisphereLight(0xeef6ff, 0xe8d7c0, 1.05)
    hemi.position.set(0, 20, 0)
    this.scene.add(hemi)

    const sun = new THREE.DirectionalLight(0xfff6e8, 1.85)
    sun.position.set(-16, 26, -12)
    sun.castShadow = true
    sun.shadow.mapSize.set(1024, 1024)
    sun.shadow.camera.near = 2
    sun.shadow.camera.far = 75
    sun.shadow.camera.left = -26
    sun.shadow.camera.right = 26
    sun.shadow.camera.top = 24
    sun.shadow.camera.bottom = -24
    sun.shadow.normalBias = 0.025
    sun.shadow.bias = -0.0001
    sun.shadow.camera.updateProjectionMatrix()
    this.sunLight = sun
    this.scene.add(sun)

    // Gentle cool sky bounce fill from opposite window
    const fillLight = new THREE.DirectionalLight(0xd4ebff, 0.52)
    fillLight.position.set(18, 14, 16)
    this.scene.add(fillLight)

    // 5. Static 5-Zone Office World
    this.staticOffice = buildStaticOffice(this.scene)
    this.scene.add(this.dynamicPodsGroup, this.dynamicAgentsGroup, this.meetingArcsGroup)

    // 6. Playable Manager Avatar
    this.playerRig = createCharacterRig({
      shirtHex: '#0284c7',
      seed: 0,
      isPlayer: true,
      contactShadowTex: this.staticOffice.contactShadowTex,
    })
    this.playerRig.root.position.copy(this.playerPos)
    this.playerRig.root.rotation.y = this.playerYaw
    this.scene.add(this.playerRig.root)

    // Click-to-move target ring marker
    this.moveMarkerRing = new THREE.Mesh(
      new THREE.RingGeometry(0.35, 0.52, 24),
      new THREE.MeshBasicMaterial({
        color: 0x0ea5e9,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
      })
    )
    this.moveMarkerRing.rotation.x = -Math.PI / 2
    this.moveMarkerRing.position.y = 0.04
    this.moveMarkerRing.visible = false
    this.scene.add(this.moveMarkerRing)

    // Nearest interactable floor highlight ring
    this.interactHighlightRing = new THREE.Mesh(
      new THREE.RingGeometry(0.85, 1.05, 32),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
      })
    )
    this.interactHighlightRing.rotation.x = -Math.PI / 2
    this.interactHighlightRing.position.y = 0.035
    this.interactHighlightRing.visible = false
    this.scene.add(this.interactHighlightRing)

    // Create initial starter pod until backend projects arrive
    this.ensureStarterPod(true)

    // 7. Wire Input, Visibility, Focus & Resize Listeners
    this.onResizeBound = () => this.handleResize()
    this.onVisibilityChangeBound = () => this.handleVisibilityChange()
    this.onWindowBlurBound = () => {
      this.windowFocused = false
      this.keys.clear()
    }
    this.onWindowFocusBound = () => {
      this.windowFocused = true
      this.requestRender()
    }
    this.onKeyDownBound = (e) => this.handleKeyDown(e)
    this.onKeyUpBound = (e) => this.handleKeyUp(e)
    this.onPointerDownBound = (e) => this.handlePointerDown(e)
    this.onPointerMoveBound = (e) => this.handlePointerMove(e)
    this.onPointerUpBound = (e) => this.handlePointerUp(e)
    this.onDoubleClickBound = (e) => this.handleDoubleClick(e)
    this.onWheelBound = (e) => this.handleWheel(e)
    this.onContextMenuBound = (e) => e.preventDefault()
    this.onPointerLockChangeBound = () => {
      this.isPointerLocked = document.pointerLockElement === this.renderer.domElement
      this.callbacks.onPointerLockChange?.(this.isPointerLocked)
    }

    window.addEventListener('resize', this.onResizeBound)
    document.addEventListener('visibilitychange', this.onVisibilityChangeBound)
    window.addEventListener('blur', this.onWindowBlurBound)
    window.addEventListener('focus', this.onWindowFocusBound)
    window.addEventListener('keydown', this.onKeyDownBound)
    window.addEventListener('keyup', this.onKeyUpBound)
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDownBound)
    window.addEventListener('pointermove', this.onPointerMoveBound)
    window.addEventListener('pointerup', this.onPointerUpBound)
    this.renderer.domElement.addEventListener('dblclick', this.onDoubleClickBound)
    this.renderer.domElement.addEventListener('wheel', this.onWheelBound, { passive: false })
    this.renderer.domElement.addEventListener('contextmenu', this.onContextMenuBound)
    document.addEventListener('pointerlockchange', this.onPointerLockChangeBound)

    // 8. Start modern Three.js animation loop
    this.lastFrameMs = performance.now()
    this.renderer.setAnimationLoop(() => this.tick())
  }

  /** Sync reactive backend state from Pinia into the 3D world */
  public syncState(data: OfficeWorldData) {
    if (this.disposed) return

    // 1. Update live wall CanvasTextures
    drawTaskBoardCanvas(this.staticOffice.taskBoardCanvas, data.tasks, data.projects)
    this.staticOffice.taskBoardTexture.needsUpdate = true

    drawPmOverviewCanvas(this.staticOffice.pmScreenCanvas, data.overview, data.projects)
    this.staticOffice.pmScreenTexture.needsUpdate = true

    const activeMeetings = data.meetings.filter((m) => m.active)
    drawMeetingScreenCanvas(this.staticOffice.meetingScreenCanvas, activeMeetings)
    this.staticOffice.meetingScreenTexture.needsUpdate = true

    // 2. Reconcile Dynamic Project Workstation Pods
    this.reconcileProjectPods(data.projects)

    // 3. Reconcile 3D Agents & Meeting Room placement
    this.reconcileAgents(data.agents, activeMeetings)

    // 4. Rebuild glowing Lead -> Sub-Agent collaboration arcs in Meeting Room
    this.rebuildMeetingArcs(activeMeetings)

    // Trigger on-demand shadow map, WebGL render & CSS2D label refresh after state sync
    this.renderer.shadowMap.needsUpdate = true
    this.labelsDirty = true
    this.needsRender = true
  }

  private requestRender() {
    this.needsRender = true
    this.labelsDirty = true
  }

  public teleportToZone(zoneId: ZoneId) {
    const spot = ZONE_TELEPORTS[zoneId]
    if (!spot) return
    soundEngine.playTeleport()
    this.clickMoveTarget = null
    this.moveMarkerRing.visible = false
    this.playerPos.set(spot.position.x, 0, spot.position.z)
    this.playerVelY = 0
    this.isGrounded = true
    this.playerYaw = spot.yaw
    this.cameraYaw = spot.yaw
    this.renderer.shadowMap.needsUpdate = true
    this.requestRender()
  }

  public teleportToProject(projectId: string) {
    const pod = this.pods.get(projectId)
    if (!pod) {
      this.teleportToZone('main_office')
      return
    }
    soundEngine.playTeleport()
    this.clickMoveTarget = null
    this.moveMarkerRing.visible = false
    this.playerPos.set(pod.deskWorldPos.x, 0, pod.deskWorldPos.z + 2.55)
    this.playerVelY = 0
    this.isGrounded = true
    this.playerYaw = Math.PI
    this.cameraYaw = Math.PI
    this.renderer.shadowMap.needsUpdate = true
    this.requestRender()
  }

  public teleportToAgent(agentId: string) {
    const entity = this.agents.get(agentId)
    if (!entity) return
    soundEngine.playTeleport()
    this.clickMoveTarget = null
    this.moveMarkerRing.visible = false
    const tx = Math.min(OFFICE_BOUNDS.maxX - 1.5, Math.max(OFFICE_BOUNDS.minX + 1.5, entity.currentPos.x))
    const tz = Math.min(OFFICE_BOUNDS.maxZ - 1.5, Math.max(OFFICE_BOUNDS.minZ + 1.5, entity.currentPos.z + 2.3))
    this.playerPos.set(tx, 0, tz)
    this.playerYaw = Math.PI
    this.cameraYaw = Math.PI
    this.renderer.shadowMap.needsUpdate = true
    this.requestRender()
  }

  public setPerfMode(mode: PerfMode) {
    if (this.disposed) return
    this.perfMode = mode
    const isEco = mode === 'eco'
    this.renderer.setPixelRatio(isEco ? 1.0 : Math.min(window.devicePixelRatio || 1, 1.25))
    this.renderer.shadowMap.enabled = !isEco
    this.sunLight.castShadow = !isEco
    const targetAniso = isEco ? 1 : 2
    this.staticOffice.taskBoardTexture.anisotropy = targetAniso
    this.staticOffice.pmScreenTexture.anisotropy = targetAniso
    this.staticOffice.meetingScreenTexture.anisotropy = targetAniso
    for (const pod of this.pods.values()) {
      pod.signTexture.anisotropy = targetAniso
    }
    this.renderer.shadowMap.needsUpdate = !isEco
    this.handleResize()
    this.requestRender()
  }

  public togglePointerLock() {
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock()
    } else {
      this.renderer.domElement.requestPointerLock?.()
    }
  }

  /** Re-render localized 3D wall textures, agent badges & interact labels when user switches language */
  public refreshLocale(data: OfficeWorldData) {
    if (this.disposed) return
    for (const item of this.staticOffice.interactables) {
      if (item.kind === 'task_board') item.label = t('interactTaskBoard')
      else if (item.kind === 'pm_office') item.label = t('interactPmOffice')
      else if (item.kind === 'meeting_room') item.label = t('interactMeetingRoom')
    }
    if (this.starterPodInteractable) {
      this.starterPodInteractable.label = t('interactStarterPod')
    }
    this.syncState(data)
    for (const ag of this.agents.values()) {
      this.updateAgentLabelHtml(ag)
    }
    if (this.nearestInteractable) {
      this.callbacks.onNearestInteractableChange({ ...this.nearestInteractable })
    }
    this.labelsDirty = true
  }

  private ensureStarterPod(show: boolean) {
    if (!show) {
      if (this.starterPodGroup) {
        this.disposeObjectTree(this.starterPodGroup)
        this.dynamicPodsGroup.remove(this.starterPodGroup)
        this.starterPodGroup = null
        this.starterPodPickables = []
        this.starterPodInteractable = null
      }
      return
    }
    if (this.starterPodGroup) return

    const group = new THREE.Group()
    const coord = getProjectPodCoord(1)
    group.position.set(coord.x, 0, coord.z)

    const desk = new THREE.Mesh(
      new THREE.BoxGeometry(2.6, 0.76, 1.15),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 })
    )
    desk.position.y = 0.38
    desk.castShadow = true
    desk.receiveShadow = true
    group.add(desk)

    // Elevated starter sign (lean 512×112)
    const signCanvas = document.createElement('canvas')
    signCanvas.width = 512
    signCanvas.height = 112
    drawProjectSignCanvas(signCanvas, null, '#0284c7')
    const signTex = new THREE.CanvasTexture(signCanvas)
    signTex.colorSpace = THREE.SRGBColorSpace
    signTex.anisotropy = this.perfMode === 'eco' ? 1 : 2
    const signBoard = new THREE.Mesh(
      new THREE.PlaneGeometry(3.2, 0.72),
      new THREE.MeshBasicMaterial({ map: signTex, side: THREE.DoubleSide })
    )
    signBoard.position.set(0, 2.55, 0)
    group.add(signBoard)

    const postMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.4, metalness: 0.5 })
    const postL = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.2, 8), postMat)
    postL.position.set(-1.25, 1.1, -0.45)
    const postR = postL.clone()
    postR.position.x = 1.25
    group.add(postL, postR)

    const info: InteractableInfo = {
      kind: 'starter_pod',
      id: 'starter_pod',
      label: t('interactStarterPod'),
      position: { x: coord.x, y: 1.2, z: coord.z },
    }
    desk.userData.interactable = info
    signBoard.userData.interactable = info

    this.starterPodGroup = group
    this.starterPodPickables = [desk, signBoard]
    this.starterPodInteractable = info
    this.dynamicPodsGroup.add(group)
  }

  private reconcileProjectPods(projects: Project[]) {
    this.ensureStarterPod(projects.length === 0)

    const nextIds = new Set(projects.map((p) => p.id))
    // Remove deleted pods
    for (const [id, pod] of this.pods.entries()) {
      if (!nextIds.has(id)) {
        this.disposeObjectTree(pod.group)
        this.dynamicPodsGroup.remove(pod.group)
        this.pods.delete(id)
      }
    }

    // Create or update pods
    projects.forEach((project, idx) => {
      const slot = Number.isFinite(project.workstationSlot) ? project.workstationSlot : idx
      const accent = POD_ACCENTS[idx % POD_ACCENTS.length]
      let pod = this.pods.get(project.id)

      if (!pod) {
        pod = this.createProjectPod(project, slot, accent)
        this.pods.set(project.id, pod)
        this.dynamicPodsGroup.add(pod.group)
      } else {
        // Refresh signboard canvas & progress pylon
        drawProjectSignCanvas(pod.signCanvas, project, accent)
        pod.signTexture.needsUpdate = true
        pod.interactable.label = t('interactProject', { name: project.name })
        this.updatePodProgressPylon(pod, project)
      }
    })
  }

  private createProjectPod(project: Project, slotIndex: number, accentHex: string): ProjectPodEntity {
    const coord = getProjectPodCoord(slotIndex)
    const group = new THREE.Group()
    group.position.set(coord.x, 0, coord.z)

    const accentMats = getPooledAccentMats(accentHex)

    // Subtle colored carpet mat defining pod footprint (pooled geometry & material)
    const podMat = new THREE.Mesh(SHARED_POD_GEO.podMat, accentMats.carpet)
    podMat.rotation.x = -Math.PI / 2
    podMat.position.y = 0.012
    podMat.receiveShadow = true
    group.add(podMat)

    // Modern oak + steel desk (only deskTop casts shadow; legs & small props skip shadow pass!)
    const deskTop = new THREE.Mesh(SHARED_POD_GEO.deskTop, SHARED_POD_MAT.deskTop)
    deskTop.position.set(0, 0.76, -0.35)
    deskTop.castShadow = true
    deskTop.receiveShadow = true
    group.add(deskTop)

    const legPositions: [number, number][] = [
      [-1.25, -0.82],
      [1.25, -0.82],
      [-1.25, 0.12],
      [1.25, 0.12],
    ]
    for (const [lx, lz] of legPositions) {
      const leg = new THREE.Mesh(SHARED_POD_GEO.deskLeg, SHARED_POD_MAT.leg)
      leg.position.set(lx, 0.37, lz)
      group.add(leg)
    }

    // Dual curved-angle monitors sharing pooled accent IDE code texture
    const codeTex = getPooledMonitorCodeTexture(accentHex)
    const screenMat = new THREE.MeshStandardMaterial({
      map: codeTex,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: codeTex,
      emissiveIntensity: 0.32,
      roughness: 0.25,
    })
    const monitorMaterials: THREE.MeshStandardMaterial[] = [screenMat]

    const monitorOffsets: [number, number, number][] = [
      [-0.56, -0.66, 0.22],
      [0.56, -0.66, -0.22],
    ]
    for (const [mx, mz, ry] of monitorOffsets) {
      const monGroup = new THREE.Group()
      monGroup.position.set(mx, 1.18, mz)
      monGroup.rotation.y = ry

      const stand = new THREE.Mesh(SHARED_POD_GEO.monStand, SHARED_POD_MAT.bezel)
      stand.position.y = -0.22
      monGroup.add(stand)

      const bezel = new THREE.Mesh(SHARED_POD_GEO.monBezel, SHARED_POD_MAT.bezel)
      monGroup.add(bezel)

      const screen = new THREE.Mesh(SHARED_POD_GEO.monScreen, screenMat)
      screen.position.z = 0.036
      monGroup.add(screen)
      group.add(monGroup)
    }

    // Keyboard, mouse, ceramic coffee mug & open notebook (all pooled, no shadow cast!)
    const kb = new THREE.Mesh(SHARED_POD_GEO.kb, SHARED_POD_MAT.bezel)
    kb.position.set(0, 0.82, -0.15)
    const mouse = new THREE.Mesh(SHARED_POD_GEO.mouse, SHARED_POD_MAT.bezel)
    mouse.position.set(0.42, 0.82, -0.14)
    const deskMug = new THREE.Mesh(SHARED_POD_GEO.deskMug, accentMats.mug)
    deskMug.position.set(0.76, 0.86, -0.08)
    const notebook = new THREE.Mesh(SHARED_POD_GEO.notebook, SHARED_POD_MAT.notebook)
    notebook.position.set(-0.76, 0.815, -0.1)
    notebook.rotation.y = 0.18
    const pen = new THREE.Mesh(SHARED_POD_GEO.pen, SHARED_POD_MAT.pen)
    pen.rotation.z = Math.PI / 2
    pen.rotation.y = 0.3
    pen.position.set(-0.74, 0.836, -0.06)
    group.add(kb, mouse, deskMug, notebook, pen)

    // Warm desk lamp on left side (pooled, no shadow cast)
    const lampBase = new THREE.Mesh(SHARED_POD_GEO.lampBase, SHARED_POD_MAT.leg)
    lampBase.position.set(-1.18, 0.82, -0.58)
    const lampStem = new THREE.Mesh(SHARED_POD_GEO.lampStem, SHARED_POD_MAT.leg)
    lampStem.position.set(-1.18, 1.03, -0.58)
    const lampShade = new THREE.Mesh(SHARED_POD_GEO.lampShade, accentMats.lamp)
    lampShade.position.set(-1.12, 1.24, -0.54)
    lampShade.rotation.z = -0.35
    group.add(lampBase, lampStem, lampShade)

    // Mini desk succulent on right side (pooled, no shadow cast)
    const miniPot = new THREE.Mesh(SHARED_POD_GEO.miniPot, SHARED_POD_MAT.miniPot)
    miniPot.position.set(1.18, 0.87, -0.45)
    const miniLeaf = new THREE.Mesh(SHARED_POD_GEO.miniLeaf, SHARED_POD_MAT.miniLeaf)
    miniLeaf.position.set(1.18, 1.02, -0.45)
    group.add(miniPot, miniLeaf)

    // Ergonomic desk chair (pooled geometry & materials; only chairBack casts shadow)
    const chairSeat = new THREE.Mesh(SHARED_POD_GEO.chairSeat, SHARED_POD_MAT.chairSeat)
    chairSeat.position.set(0, 0.46, 0.58)
    const chairBack = new THREE.Mesh(SHARED_POD_GEO.chairBack, accentMats.chairBack)
    chairBack.position.set(0, 0.82, 0.84)
    chairBack.castShadow = true
    const chairStem = new THREE.Mesh(SHARED_POD_GEO.chairStem, SHARED_POD_MAT.leg)
    chairStem.position.set(0, 0.22, 0.58)
    group.add(chairSeat, chairBack, chairStem)

    // Elevated Project Name Signboard (lean 512×112 texture, pooled frame geometry, no shadow cast)
    const signCanvas = document.createElement('canvas')
    signCanvas.width = 512
    signCanvas.height = 112
    drawProjectSignCanvas(signCanvas, project, accentHex)
    const signTexture = new THREE.CanvasTexture(signCanvas)
    signTexture.colorSpace = THREE.SRGBColorSpace
    signTexture.anisotropy = this.perfMode === 'eco' ? 1 : 2

    const signBoard = new THREE.Mesh(
      SHARED_POD_GEO.signBoard,
      new THREE.MeshStandardMaterial({ map: signTexture, roughness: 0.4 })
    )
    signBoard.position.set(0, 3.22, -0.82)
    group.add(signBoard)

    const postL = new THREE.Mesh(SHARED_POD_GEO.signPost, SHARED_POD_MAT.leg)
    postL.position.set(-1.32, 1.48, -0.82)
    const postR = new THREE.Mesh(SHARED_POD_GEO.signPost, SHARED_POD_MAT.leg)
    postR.position.set(1.32, 1.48, -0.82)
    group.add(postL, postR)

    // Project Progress Bar Pylon (pooled geometries, no shadow cast)
    const pylonBase = new THREE.Mesh(SHARED_POD_GEO.pylonBase, SHARED_POD_MAT.leg)
    pylonBase.position.set(1.78, 0.07, -0.45)
    group.add(pylonBase)

    const pylonShell = new THREE.Mesh(SHARED_POD_GEO.pylonShell, SHARED_POD_MAT.pylonShell)
    pylonShell.position.set(1.78, 0.96, -0.45)
    group.add(pylonShell)

    const pylonFillMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x10b981,
      emissiveIntensity: 0.4,
      roughness: 0.3,
    })
    const pylonFillMesh = new THREE.Mesh(SHARED_POD_GEO.pylonFill, pylonFillMat)
    pylonFillMesh.position.set(1.78, 0.9, -0.45)
    group.add(pylonFillMesh)

    const interactable: InteractableInfo = {
      kind: 'project',
      id: project.id,
      label: t('interactProject', { name: project.name }),
      position: { x: coord.x, y: 1.2, z: coord.z },
    }
    deskTop.userData.interactable = interactable
    signBoard.userData.interactable = interactable
    pylonShell.userData.interactable = interactable

    const podEntity: ProjectPodEntity = {
      projectId: project.id,
      slotIndex,
      group,
      collider: {
        minX: coord.x - 1.75,
        maxX: coord.x + 2.0,
        minZ: coord.z - 1.05,
        maxZ: coord.z + 0.95,
        label: project.name,
      },
      pickables: [deskTop, signBoard, pylonShell],
      interactable,
      signCanvas,
      signTexture,
      monitorMaterials,
      pylonFillMesh,
      pylonFillMat,
      seatWorldPos: new THREE.Vector3(coord.x, 0, coord.z + 0.52),
      deskWorldPos: new THREE.Vector3(coord.x, 0, coord.z),
    }
    this.updatePodProgressPylon(podEntity, project)
    return podEntity
  }

  private updatePodProgressPylon(pod: ProjectPodEntity, project: Project) {
    if (project.progressStatus === 'unknown' || project.progressPercent === null) {
      // Honest Unknown state: calm slate indicator at minimal height
      pod.pylonFillMesh.scale.y = 0.12
      pod.pylonFillMesh.position.y = 0.24
      pod.pylonFillMat.color.setHex(0x94a3b8)
      pod.pylonFillMat.emissive.setHex(0x64748b)
    } else {
      const ratio = Math.max(0.08, Math.min(1, project.progressPercent / 100))
      pod.pylonFillMesh.scale.y = ratio
      pod.pylonFillMesh.position.y = 0.15 + (1.5 * ratio) / 2
      const hex = ratio >= 1 ? 0x10b981 : ratio >= 0.5 ? 0x0ea5e9 : 0xf59e0b
      pod.pylonFillMat.color.setHex(hex)
      pod.pylonFillMat.emissive.setHex(hex)
    }
  }

  private reconcileAgents(agentList: Agent[], activeMeetings: MeetingSession[]) {
    const nextIds = new Set(agentList.map((a) => a.id))

    // Remove deleted agents (critically remove CSS2D DOM elements per threejs-labels skill!)
    for (const [id, entity] of this.agents.entries()) {
      if (!nextIds.has(id)) {
        entity.labelObject.element.remove()
        this.disposeObjectTree(entity.rig.root, false)
        this.dynamicAgentsGroup.remove(entity.rig.root)
        this.agents.delete(id)
      }
    }

    // Build lookup of meeting room assignments
    const meetingSeatByAgent = new Map<string, { x: number; z: number; yaw: number }>()
    const currentMeeting = activeMeetings[0]
    if (currentMeeting) {
      const participants = [currentMeeting.leadAgentId, ...currentMeeting.subAgentIds].filter(Boolean)
      const uniqueParticipants = Array.from(new Set(participants))
      uniqueParticipants.forEach((agentId, idx) => {
        meetingSeatByAgent.set(agentId, getMeetingSeatCoord(idx, uniqueParticipants.length))
      })
    }

    // Count agents per project pod so multiple agents on one project stand neatly side-by-side
    const agentsPerProject = new Map<string, number>()

    agentList.forEach((agent, idx) => {
      let entity = this.agents.get(agent.id)
      if (!entity) {
        entity = this.createAgentEntity(agent, idx + 1)
        this.agents.set(agent.id, entity)
        this.dynamicAgentsGroup.add(entity.rig.root)
      } else {
        entity.data = agent
        entity.interactable.label = t('interactAgent', { name: agent.name })
      }

      // Compute target world location & seated state
      const meetingSeat = meetingSeatByAgent.get(agent.id)
      if (meetingSeat) {
        entity.targetPos.set(meetingSeat.x, 0, meetingSeat.z)
        entity.targetYaw = meetingSeat.yaw
        entity.isSeated = true
        entity.labelObject.position.set(0, 1.85, 0)
      } else if (agent.projectId && this.pods.has(agent.projectId)) {
        const pod = this.pods.get(agent.projectId)!
        const offsetIdx = agentsPerProject.get(agent.projectId) ?? 0
        agentsPerProject.set(agent.projectId, offsetIdx + 1)

        if (offsetIdx === 0) {
          entity.targetPos.copy(pod.seatWorldPos)
          entity.targetYaw = Math.PI // face desk & monitors (-Z)
          entity.isSeated = agent.status !== 'thinking'
          entity.labelObject.position.set(0, 1.78, 0.28)
          if (agent.status === 'thinking') {
            entity.targetPos.set(pod.seatWorldPos.x - 1.35, 0, pod.seatWorldPos.z + 0.55)
            entity.targetYaw = 0.6
          }
        } else {
          // Offset secondary agents neatly left/right beside the workstation & stagger CSS2D badge positions so zero overlap!
          const side = offsetIdx % 2 === 1 ? -1 : 1
          const tier = Math.floor((offsetIdx - 1) / 2)
          entity.targetPos.set(
            pod.seatWorldPos.x + side * (1.58 + tier * 0.45),
            0,
            pod.seatWorldPos.z + 0.58 + tier * 0.95
          )
          entity.targetYaw = Math.PI - side * 0.35
          entity.isSeated = false
          entity.labelObject.position.set(side * 0.25, 2.24 + (offsetIdx % 2) * 0.16, 0.18)
        }
      } else {
        // Unassigned / studio-level agent hangs near South-Center collaboration area
        const angle = idx * 0.9
        entity.targetPos.set(-1.5 + Math.cos(angle) * 2.2, 0, 11.2 + Math.sin(angle) * 1.2)
        entity.targetYaw = Math.PI
        entity.isSeated = false
        entity.labelObject.position.set(0, 1.85, 0.2)
      }

      // First placement snaps cleanly without sliding from origin
      if (entity.currentPos.lengthSq() === 0) {
        entity.currentPos.copy(entity.targetPos)
        entity.rig.root.position.copy(entity.currentPos)
        entity.rig.root.rotation.y = entity.targetYaw
      }

      entity.interactable.position = {
        x: entity.targetPos.x,
        y: 1.4,
        z: entity.targetPos.z,
      }
      this.updateAgentLabelHtml(entity)
    })
  }

  private createAgentEntity(agent: Agent, seed: number): AgentEntity {
    const rig = createCharacterRig({
      shirtHex: agent.avatarColor || POD_ACCENTS[seed % POD_ACCENTS.length],
      seed,
      isPlayer: false,
      contactShadowTex: this.staticOffice.contactShadowTex,
    })

    // Invisible clean cylinder hitbox for accurate single-click picking (pooled!)
    const pickHitbox = new THREE.Mesh(SHARED_POD_GEO.agentHitbox, SHARED_POD_MAT.agentHitbox)
    pickHitbox.position.y = 0.88
    const interactable: InteractableInfo = {
      kind: 'agent',
      id: agent.id,
      label: t('interactAgent', { name: agent.name }),
      position: { x: 0, y: 1.4, z: 0 },
    }
    pickHitbox.userData.interactable = interactable
    rig.root.add(pickHitbox)

    // CSS2D Overhead Floating Status Badge (nested inner div so CSS2DRenderer transform never conflicts)
    const wrapper = document.createElement('div')
    wrapper.style.pointerEvents = 'none'
    const inner = document.createElement('div')
    inner.className =
      'agent-billboard rounded-xl border border-white/80 bg-white/90 px-2.5 py-1.5 text-[11px] shadow-md backdrop-blur-md'
    inner.style.minWidth = '136px'
    inner.style.maxWidth = '210px'
    inner.addEventListener('pointerdown', (e) => {
      e.stopPropagation()
    })
    inner.addEventListener('click', (e) => {
      e.stopPropagation()
      this.callbacks.onInspect('agent', agent.id)
    })
    wrapper.appendChild(inner)

    const labelObject = new CSS2DObject(wrapper)
    labelObject.position.set(0, 1.78, 0.28)
    rig.root.add(labelObject)

    const entity: AgentEntity = {
      agentId: agent.id,
      rig,
      seed,
      labelObject,
      labelEl: inner,
      lodMode: 'full',
      isHovered: false,
      pickHitbox,
      interactable,
      currentPos: new THREE.Vector3(),
      targetPos: new THREE.Vector3(),
      targetYaw: Math.PI,
      isSeated: true,
      data: agent,
    }
    inner.addEventListener('mouseenter', () => {
      entity.isHovered = true
      this.requestRender()
    })
    inner.addEventListener('mouseleave', () => {
      entity.isHovered = false
      this.requestRender()
    })
    this.updateAgentLabelHtml(entity)
    return entity
  }

  private updateAgentLabelHtml(entity: AgentEntity) {
    const a = entity.data
    const st = AGENT_STATUS_META[a.status] ?? AGENT_STATUS_META.waiting

    if (entity.lodMode === 'hidden') {
      entity.labelObject.visible = false
      return
    }

    entity.labelObject.visible = true

    const connDotColor =
      a.connectionMode === 'connected_real'
        ? 'bg-emerald-500'
        : a.connectionMode === 'spawned_real'
          ? 'bg-sky-500'
          : 'bg-slate-400'

    const isExpanded =
      entity.isHovered ||
      a.status === 'working' ||
      a.status === 'error' ||
      (entity.lodMode === 'full' && Boolean(a.currentTaskTitle))

    if (!isExpanded) {
      // Visual-first ultra-minimal resting pill: status dot + short name only!
      entity.labelEl.className =
        'agent-billboard rounded-full border border-white/80 bg-white/86 px-2.5 py-0.5 text-[10px] shadow-xs backdrop-blur-sm'
      entity.labelEl.style.minWidth = '0'
      entity.labelEl.style.maxWidth = '136px'
      entity.labelEl.style.opacity = entity.lodMode === 'compact' ? '0.82' : '0.96'
      entity.labelEl.innerHTML = `
        <div class="flex items-center gap-1.5">
          <span class="h-1.5 w-1.5 shrink-0 rounded-full ${st.dot}"></span>
          <span class="truncate font-semibold text-slate-800">${escapeHtml(a.name)}</span>
        </div>
      `
      return
    }

    // Expanded pill only on hover / working / error: clean 1-line active task + tiny connection dot
    entity.labelEl.className =
      'agent-billboard rounded-xl border border-white/85 bg-white/94 px-2.5 py-1.5 text-[10px] shadow-md backdrop-blur-md'
    entity.labelEl.style.minWidth = '112px'
    entity.labelEl.style.maxWidth = '188px'
    entity.labelEl.style.opacity = '1'
    const elapsed =
      a.taskStartedAt && (a.status === 'working' || a.status === 'thinking')
        ? formatElapsed(a.taskStartedAt)
        : ''
    const taskLine = a.currentTaskTitle
      ? `<div class="mt-0.5 truncate text-[10px] font-medium text-slate-500">${escapeHtml(a.currentTaskTitle)}</div>`
      : ''

    entity.labelEl.innerHTML = `
      <div class="flex items-center justify-between gap-1.5">
        <div class="flex min-w-0 items-center gap-1.5">
          <span class="h-1.5 w-1.5 shrink-0 rounded-full ${st.dot}"></span>
          <span class="truncate font-bold text-slate-900">${escapeHtml(a.name)}</span>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          ${elapsed ? `<span class="font-mono text-[9px] font-semibold text-emerald-700">${elapsed}</span>` : ''}
          <span class="h-2 w-2 rounded-full ring-1 ring-white ${connDotColor}"></span>
        </div>
      </div>
      ${taskLine}
    `
  }

  private rebuildMeetingArcs(activeMeetings: MeetingSession[]) {
    // Clear existing arcs (only dispose non-shared geometries/materials!)
    for (const arc of this.meetingArcs) {
      arc.line.geometry.dispose()
      ;(arc.line.material as THREE.Material).dispose()
      this.meetingArcsGroup.remove(arc.line, arc.pulseDot)
    }
    this.meetingArcs = []

    const meeting = activeMeetings[0]
    if (!meeting) return

    const lead = this.agents.get(meeting.leadAgentId)
    if (!lead) return

    for (const subId of meeting.subAgentIds) {
      const sub = this.agents.get(subId)
      if (!sub) continue
      const p0 = lead.targetPos.clone().add(new THREE.Vector3(0, 1.35, 0))
      const p2 = sub.targetPos.clone().add(new THREE.Vector3(0, 1.35, 0))
      const mid = p0.clone().lerp(p2, 0.5)
      mid.y += 1.25
      mid.x = (mid.x + MEETING_TABLE_CENTER.x) * 0.5
      mid.z = (mid.z + MEETING_TABLE_CENTER.z) * 0.5

      const curve = new THREE.QuadraticBezierCurve3(p0, mid, p2)
      const pts = curve.getPoints(28)
      const geo = new THREE.BufferGeometry().setFromPoints(pts)
      const mat = new THREE.LineBasicMaterial({ color: 0x0ea5e9, transparent: true, opacity: 0.85 })
      const line = new THREE.Line(geo, mat)

      const pulseDot = new THREE.Mesh(SHARED_POD_GEO.pulseDot, SHARED_POD_MAT.pulseDot)
      this.meetingArcsGroup.add(line, pulseDot)
      this.meetingArcs.push({ line, pulseDot, curve })
    }
  }

  private getAllColliders(): AABB[] {
    const all = [...this.staticOffice.colliders]
    for (const pod of this.pods.values()) {
      all.push(pod.collider)
    }
    return all
  }

  private getAllPickables(): THREE.Object3D[] {
    const list: THREE.Object3D[] = [...this.staticOffice.pickables, ...this.starterPodPickables]
    for (const pod of this.pods.values()) {
      list.push(...pod.pickables)
    }
    for (const ag of this.agents.values()) {
      list.push(ag.pickHitbox)
    }
    return list
  }

  private getAllInteractables(): InteractableInfo[] {
    const list: InteractableInfo[] = [...this.staticOffice.interactables]
    if (this.starterPodInteractable) list.push(this.starterPodInteractable)
    for (const pod of this.pods.values()) {
      list.push(pod.interactable)
    }
    for (const ag of this.agents.values()) {
      list.push(ag.interactable)
    }
    return list
  }

  private resolvePlayerCollision(nextX: number, nextZ: number): { x: number; z: number } {
    const radius = 0.42
    let x = Math.max(OFFICE_BOUNDS.minX + radius, Math.min(OFFICE_BOUNDS.maxX - radius, nextX))
    let z = Math.max(OFFICE_BOUNDS.minZ + radius, Math.min(OFFICE_BOUNDS.maxZ - radius, nextZ))

    const colliders = this.getAllColliders()

    // Slide X first
    for (const box of colliders) {
      if (z + radius > box.minZ && z - radius < box.maxZ) {
        if (x + radius > box.minX && x - radius < box.maxX) {
          const pushLeft = box.minX - radius
          const pushRight = box.maxX + radius
          x = Math.abs(this.playerPos.x - pushLeft) < Math.abs(this.playerPos.x - pushRight)
            ? pushLeft
            : pushRight
        }
      }
    }

    // Then slide Z
    for (const box of colliders) {
      if (x + radius > box.minX && x - radius < box.maxX) {
        if (z + radius > box.minZ && z - radius < box.maxZ) {
          const pushBack = box.minZ - radius
          const pushFront = box.maxZ + radius
          z = Math.abs(this.playerPos.z - pushBack) < Math.abs(this.playerPos.z - pushFront)
            ? pushBack
            : pushFront
        }
      }
    }

    return { x, z }
  }

  private handleVisibilityChange() {
    if (this.disposed) return
    if (document.hidden) {
      this.isPaused = true
      this.renderer.setAnimationLoop(null)
    } else if (this.isPaused) {
      this.isPaused = false
      this.lastFrameMs = performance.now()
      this.lastRenderMs = 0
      this.requestRender()
      this.renderer.shadowMap.needsUpdate = this.renderer.shadowMap.enabled
      this.renderer.setAnimationLoop(() => this.tick())
    }
  }

  private hasActiveAgents(): boolean {
    if (this.meetingArcs.length > 0) return true
    for (const ag of this.agents.values()) {
      if (
        ag.data.status === 'working' ||
        ag.data.status === 'thinking' ||
        ag.data.status === 'completed' ||
        ag.data.status === 'error' ||
        ag.currentPos.distanceToSquared(ag.targetPos) > 0.0004
      ) {
        return true
      }
    }
    return false
  }

  private hasActiveMotion(): boolean {
    if (
      this.keys.size > 0 ||
      !this.isGrounded ||
      this.clickMoveTarget !== null ||
      this.isPointerDragging ||
      this.isPointerLocked
    ) {
      return true
    }
    if (this.currentCamPos.distanceToSquared(this.scratchDesiredPos) > 0.002) {
      return true
    }
    return this.hasActiveAgents()
  }

  private tick() {
    if (this.disposed || this.isPaused) return
    const now = performance.now()

    const active = this.hasActiveMotion()

    // True demand-driven 0fps idle rendering:
    // When completely idle (or window unfocused with no working agents), skip WebGL draw completely (0% GPU!)
    if (!active && !this.needsRender) {
      this.lastFrameMs = now
      return
    }
    if (!this.windowFocused && !this.hasActiveAgents() && !this.needsRender) {
      this.lastFrameMs = now
      return
    }

    // Active frame cap: 60fps in Balanced (no 120Hz burn), 30fps in Eco
    const targetFps = this.perfMode === 'eco' ? 30 : 60
    const minIntervalMs = 1000 / targetFps
    if (active && !this.needsRender && this.lastRenderMs !== 0 && now - this.lastRenderMs < minIntervalMs) {
      return
    }
    this.lastRenderMs = now
    this.needsRender = false

    const dt = Math.min((now - this.lastFrameMs) / 1000, 0.05)
    this.lastFrameMs = now
    this.elapsedSeconds += dt

    const playerMoved = this.updatePlayer(dt)
    const cameraMoved = this.updateCamera(dt)
    const agentsChanged = this.updateAgentsAndPods(dt)
    this.updateEnvironment(dt)
    this.updateNearestInteractable()

    if (this.renderer.shadowMap.enabled && (playerMoved || agentsChanged.shadowsDirty)) {
      this.renderer.shadowMap.needsUpdate = true
    }

    // Refresh agent elapsed time labels every 1 second for active agents
    if (now - this.lastLabelRefreshMs > 1000) {
      this.lastLabelRefreshMs = now
      for (const ag of this.agents.values()) {
        if ((ag.data.status === 'working' || ag.data.status === 'thinking') && ag.lodMode !== 'hidden') {
          this.updateAgentLabelHtml(ag)
          this.labelsDirty = true
        }
      }
    }

    this.renderer.render(this.scene, this.camera)

    if (cameraMoved || agentsChanged.labelsDirty || this.labelsDirty) {
      this.labelRenderer.render(this.scene, this.camera)
      this.labelsDirty = false
    }
  }

  private updatePlayer(dt: number): boolean {
    // Compute movement input relative to camera yaw
    let inputForward = 0
    let inputRight = 0
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) inputForward += 1
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) inputForward -= 1
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) inputRight += 1
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) inputRight -= 1

    const isSprinting = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')
    const maxSpeed = isSprinting ? 8.6 : 5.2

    let moveX = 0
    let moveZ = 0
    let speedRatio = 0
    let moved = false

    if (inputForward !== 0 || inputRight !== 0) {
      // Manual WASD cancels click-to-move
      this.clickMoveTarget = null
      this.moveMarkerRing.visible = false

      const forwardX = Math.sin(this.cameraYaw)
      const forwardZ = Math.cos(this.cameraYaw)
      const rightX = -Math.cos(this.cameraYaw)
      const rightZ = Math.sin(this.cameraYaw)

      moveX = forwardX * inputForward + rightX * inputRight
      moveZ = forwardZ * inputForward + rightZ * inputRight
      const len = Math.hypot(moveX, moveZ)
      if (len > 0.001) {
        moveX = (moveX / len) * maxSpeed
        moveZ = (moveZ / len) * maxSpeed
        speedRatio = 1
      }
    } else if (this.clickMoveTarget) {
      const dx = this.clickMoveTarget.x - this.playerPos.x
      const dz = this.clickMoveTarget.z - this.playerPos.z
      const dist = Math.hypot(dx, dz)
      if (dist < 0.35) {
        this.clickMoveTarget = null
        this.moveMarkerRing.visible = false
      } else {
        const speed = dist > 4 ? 6.8 : 4.8
        moveX = (dx / dist) * speed
        moveZ = (dz / dist) * speed
        speedRatio = 0.85
        this.moveMarkerRing.rotation.z = this.elapsedSeconds * 2.5
      }
    }

    // Apply horizontal movement + smooth AABB sliding collision
    if (Math.abs(moveX) > 0.001 || Math.abs(moveZ) > 0.001) {
      const resolved = this.resolvePlayerCollision(
        this.playerPos.x + moveX * dt,
        this.playerPos.z + moveZ * dt
      )
      this.playerPos.x = resolved.x
      this.playerPos.z = resolved.z
      moved = true

      const targetYaw = Math.atan2(moveX, moveZ)
      this.playerYaw = lerpAngle(this.playerYaw, targetYaw, Math.min(1, dt * 12))
      if (this.isGrounded) {
        soundEngine.playFootstep(isSprinting)
      }
    }

    // Jump & gravity
    if (!this.isGrounded || this.playerVelY !== 0) {
      moved = true
      this.playerVelY -= 19.5 * dt
      this.playerPos.y += this.playerVelY * dt
      if (this.playerPos.y <= 0) {
        this.playerPos.y = 0
        this.playerVelY = 0
        this.isGrounded = true
      }
    }

    this.playerRig.root.position.copy(this.playerPos)
    this.playerRig.root.rotation.y = this.playerYaw
    animatePlayerRig(this.playerRig, this.elapsedSeconds, speedRatio, isSprinting, !this.isGrounded)
    return moved
  }

  private updateCamera(dt: number): boolean {
    // Third-person spring camera positioned behind cameraYaw, clamped strictly inside office interior walls!
    this.scratchPrevCamPos.copy(this.currentCamPos)
    this.scratchPrevCamLook.copy(this.currentCamLook)

    const horizDist = Math.cos(this.cameraPitch) * this.cameraDistance
    const vertHeight = Math.sin(this.cameraPitch) * this.cameraDistance + 1.65

    const rawX = this.playerPos.x - Math.sin(this.cameraYaw) * horizDist
    const rawZ = this.playerPos.z - Math.cos(this.cameraYaw) * horizDist

    const clampedX = Math.max(-18.8, Math.min(18.8, rawX))
    const clampedZ = Math.max(-14.6, Math.min(14.7, rawZ))

    this.scratchDesiredPos.set(
      clampedX,
      Math.max(1.2, Math.min(11.5, this.playerPos.y + vertHeight)),
      clampedZ
    )
    this.scratchDesiredLook.set(
      this.playerPos.x,
      this.playerPos.y + 1.45,
      this.playerPos.z
    )

    const smooth = 1 - Math.exp(-10 * dt)
    this.currentCamPos.lerp(this.scratchDesiredPos, smooth)
    this.currentCamPos.x = Math.max(-18.8, Math.min(18.8, this.currentCamPos.x))
    this.currentCamPos.z = Math.max(-14.6, Math.min(14.7, this.currentCamPos.z))
    this.currentCamLook.lerp(this.scratchDesiredLook, smooth)

    this.camera.position.copy(this.currentCamPos)
    this.camera.lookAt(this.currentCamLook)

    return (
      this.currentCamPos.distanceToSquared(this.scratchPrevCamPos) > 1e-6 ||
      this.currentCamLook.distanceToSquared(this.scratchPrevCamLook) > 1e-6
    )
  }

  private updateAgentsAndPods(dt: number): { shadowsDirty: boolean; labelsDirty: boolean } {
    const workingProjectIds = new Set<string>()
    let shadowsDirty = false
    let labelsDirty = false

    for (const ag of this.agents.values()) {
      // Smoothly move agent toward target seat (e.g., walking to Meeting Room)
      if (ag.currentPos.distanceToSquared(ag.targetPos) > 0.0004) {
        ag.currentPos.lerp(ag.targetPos, 1 - Math.exp(-5 * dt))
        ag.rig.root.position.copy(ag.currentPos)
        shadowsDirty = true
        labelsDirty = true
      }
      ag.rig.root.rotation.y = lerpAngle(ag.rig.root.rotation.y, ag.targetYaw, Math.min(1, dt * 8))

      animateAgentRig(ag.rig, ag.data.status, this.elapsedSeconds, ag.seed, ag.isSeated)
      if (
        ag.data.status === 'working' ||
        ag.data.status === 'thinking' ||
        ag.data.status === 'completed' ||
        ag.data.status === 'error'
      ) {
        shadowsDirty = true
      }

      // Proximity-based 3-tier LOD for agent CSS2D badges (DOM only mutates when LOD changes!)
      const playerDist = this.playerPos.distanceTo(ag.currentPos)
      const isPriority = ag.data.status === 'working' || ag.data.status === 'error'
      let nextLod: BadgeLodMode
      if (playerDist <= 8.5 || ag.isHovered) {
        nextLod = 'full'
      } else if (playerDist <= 15.0 || isPriority) {
        nextLod = 'compact'
      } else {
        nextLod = 'hidden'
      }

      if (nextLod !== ag.lodMode) {
        ag.lodMode = nextLod
        this.updateAgentLabelHtml(ag)
        labelsDirty = true
      }

      if ((ag.data.status === 'working' || ag.data.status === 'thinking') && ag.data.projectId) {
        workingProjectIds.add(ag.data.projectId)
      }
    }

    // Subtle live monitor glow pulse on active project pods
    for (const pod of this.pods.values()) {
      const isWorking = workingProjectIds.has(pod.projectId)
      const glow = isWorking ? 0.36 + Math.sin(this.elapsedSeconds * 5 + pod.slotIndex) * 0.14 : 0.24
      for (const mat of pod.monitorMaterials) {
        mat.emissiveIntensity = glow
      }
    }

    // Animate Meeting Room glowing lead -> sub-agent pulse beads
    for (let i = 0; i < this.meetingArcs.length; i++) {
      const arc = this.meetingArcs[i]
      const u = (this.elapsedSeconds * 0.45 + i * 0.27) % 1
      arc.curve.getPoint(u, arc.pulseDot.position)
    }

    return { shadowsDirty, labelsDirty }
  }

  private updateEnvironment(dt: number) {
    // Gently drift exterior clouds
    this.staticOffice.cloudsGroup.children.forEach((cloud, idx) => {
      cloud.position.x += dt * (0.28 + idx * 0.05)
      if (cloud.position.x > 55) cloud.position.x = -55
    })
  }

  private updateNearestInteractable() {
    const interactables = this.getAllInteractables()
    let best: InteractableInfo | null = null
    let bestDistSq = 3.8 * 3.8

    for (const item of interactables) {
      const dx = item.position.x - this.playerPos.x
      const dz = item.position.z - this.playerPos.z
      const dSq = dx * dx + dz * dz
      if (dSq < bestDistSq) {
        bestDistSq = dSq
        best = item
      }
    }

    if (best) {
      this.interactHighlightRing.visible = true
      this.interactHighlightRing.position.set(best.position.x, 0.035, best.position.z)
      const pulse = 1 + Math.sin(this.elapsedSeconds * 4.5) * 0.07
      this.interactHighlightRing.scale.set(pulse, pulse, 1)
    } else {
      this.interactHighlightRing.visible = false
    }

    if (best?.id !== this.nearestInteractable?.id || best?.kind !== this.nearestInteractable?.kind) {
      this.nearestInteractable = best
      this.callbacks.onNearestInteractableChange(best)
    }
  }

  private isTypingInForm(e: KeyboardEvent): boolean {
    const el = e.target as HTMLElement | null
    if (!el) return false
    const tag = el.tagName
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
  }

  private handleKeyDown(e: KeyboardEvent) {
    if (this.isTypingInForm(e)) return
    soundEngine.unlock()

    this.keys.add(e.code)
    this.requestRender()

    if (e.code === 'Space' && this.isGrounded) {
      e.preventDefault()
      this.isGrounded = false
      this.playerVelY = 7.4
      soundEngine.playJump()
    }

    if (e.code === 'KeyE' && this.nearestInteractable) {
      e.preventDefault()
      soundEngine.playInteract()
      this.callbacks.onInspect(this.nearestInteractable.kind, this.nearestInteractable.id)
    }

    if (e.code === 'KeyM') {
      e.preventDefault()
      this.togglePointerLock()
    }
  }

  private handleKeyUp(e: KeyboardEvent) {
    this.keys.delete(e.code)
  }

  private updatePointerNdc(e: MouseEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect()
    this.pointerNdc.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    )
  }

  private handlePointerDown(e: PointerEvent) {
    soundEngine.unlock()
    this.isPointerDragging = true
    this.lastPointerPos = { x: e.clientX, y: e.clientY }
    this.pointerMovedDist = 0
  }

  private handlePointerMove(e: PointerEvent) {
    if (this.isPointerLocked) {
      this.cameraYaw -= e.movementX * 0.0032
      this.cameraPitch = Math.max(0.18, Math.min(1.18, this.cameraPitch + e.movementY * 0.0028))
      this.requestRender()
      return
    }
    if (!this.isPointerDragging) return
    const dx = e.clientX - this.lastPointerPos.x
    const dy = e.clientY - this.lastPointerPos.y
    this.lastPointerPos = { x: e.clientX, y: e.clientY }
    this.pointerMovedDist += Math.hypot(dx, dy)

    if (this.pointerMovedDist > 4) {
      this.cameraYaw -= dx * 0.0055
      this.cameraPitch = Math.max(0.18, Math.min(1.18, this.cameraPitch + dy * 0.0045))
      this.requestRender()
    }
  }

  private handlePointerUp(e: PointerEvent) {
    if (!this.isPointerDragging) return
    this.isPointerDragging = false

    // Treat as clean single-click if pointer barely dragged
    if (this.pointerMovedDist <= 6 && e.button === 0) {
      this.updatePointerNdc(e)
      this.raycaster.setFromCamera(this.pointerNdc, this.camera)

      if (e.shiftKey) {
        this.tryClickToMove()
        return
      }

      const hits = this.raycaster.intersectObjects(this.getAllPickables(), false)
      if (hits.length > 0) {
        const info = hits[0].object.userData.interactable as InteractableInfo | undefined
        if (info) {
          soundEngine.playInteract()
          this.callbacks.onInspect(info.kind, info.id)
        }
      }
    }
  }

  private handleDoubleClick(e: MouseEvent) {
    this.updatePointerNdc(e)
    this.raycaster.setFromCamera(this.pointerNdc, this.camera)
    this.tryClickToMove()
  }

  private tryClickToMove() {
    const floorHits = this.raycaster.intersectObject(this.staticOffice.floorMesh, false)
    if (floorHits.length > 0) {
      const pt = floorHits[0].point
      const clampedX = Math.max(OFFICE_BOUNDS.minX + 0.8, Math.min(OFFICE_BOUNDS.maxX - 0.8, pt.x))
      const clampedZ = Math.max(OFFICE_BOUNDS.minZ + 0.8, Math.min(OFFICE_BOUNDS.maxZ - 0.8, pt.z))
      this.clickMoveTarget = new THREE.Vector3(clampedX, 0, clampedZ)
      this.moveMarkerRing.position.set(clampedX, 0.04, clampedZ)
      this.moveMarkerRing.visible = true
    }
  }

  private handleWheel(e: WheelEvent) {
    e.preventDefault()
    this.cameraDistance = Math.max(4.8, Math.min(22, this.cameraDistance + e.deltaY * 0.008))
    this.requestRender()
  }

  private handleResize() {
    if (this.disposed) return
    const w = this.container.clientWidth || window.innerWidth
    const h = Math.max(1, this.container.clientHeight || window.innerHeight)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(w, h)
    this.labelRenderer.setSize(w, h)
    this.requestRender()
  }

  private disposeObjectTree(root: THREE.Object3D, disposeGeometries = true) {
    root.traverse((obj) => {
      if (obj instanceof CSS2DObject) {
        obj.element?.remove()
      }
      if (obj instanceof THREE.Mesh) {
        if (disposeGeometries && obj.geometry && !obj.geometry.userData?.shared) {
          obj.geometry.dispose()
        }
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
          for (const m of mats) {
            if (m.userData?.shared) continue
            const mapTex = 'map' in m && m.map instanceof THREE.Texture ? m.map : null
            const emissiveTex = 'emissiveMap' in m && m.emissiveMap instanceof THREE.Texture ? m.emissiveMap : null
            if (mapTex && !mapTex.userData?.shared) mapTex.dispose()
            if (emissiveTex && emissiveTex !== mapTex && !emissiveTex.userData?.shared) {
              emissiveTex.dispose()
            }
            m.dispose()
          }
        }
      }
    })
  }

  public dispose() {
    if (this.disposed) return
    this.disposed = true
    this.renderer.setAnimationLoop(null)

    window.removeEventListener('resize', this.onResizeBound)
    document.removeEventListener('visibilitychange', this.onVisibilityChangeBound)
    window.removeEventListener('blur', this.onWindowBlurBound)
    window.removeEventListener('focus', this.onWindowFocusBound)
    window.removeEventListener('keydown', this.onKeyDownBound)
    window.removeEventListener('keyup', this.onKeyUpBound)
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDownBound)
    window.removeEventListener('pointermove', this.onPointerMoveBound)
    window.removeEventListener('pointerup', this.onPointerUpBound)
    this.renderer.domElement.removeEventListener('dblclick', this.onDoubleClickBound)
    this.renderer.domElement.removeEventListener('wheel', this.onWheelBound)
    this.renderer.domElement.removeEventListener('contextmenu', this.onContextMenuBound)
    document.removeEventListener('pointerlockchange', this.onPointerLockChangeBound)

    for (const ag of this.agents.values()) {
      ag.labelObject.element.remove()
    }
    this.disposeObjectTree(this.scene)
    this.renderer.dispose()
    this.renderer.domElement.remove()
    this.labelRenderer.domElement.remove()
  }
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI
  return a + diff * t
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

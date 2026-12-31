import * as THREE from 'three'
import {
  createContactShadowTexture,
  createDaylightSkyTexture,
  createLightTileTexture,
  createWoodFloorTexture,
  drawMeetingScreenCanvas,
  drawPmOverviewCanvas,
  drawTaskBoardCanvas,
} from './textures'
import { MEETING_TABLE_CENTER, OFFICE_BOUNDS } from './officeLayout'
import type { AABB, InteractableInfo } from './types'
import { t } from '@/i18n'

export interface StaticOfficeBuildResult {
  colliders: AABB[]
  pickables: THREE.Object3D[]
  interactables: InteractableInfo[]
  floorMesh: THREE.Mesh
  contactShadowTex: THREE.CanvasTexture
  taskBoardCanvas: HTMLCanvasElement
  taskBoardTexture: THREE.CanvasTexture
  pmScreenCanvas: HTMLCanvasElement
  pmScreenTexture: THREE.CanvasTexture
  meetingScreenCanvas: HTMLCanvasElement
  meetingScreenTexture: THREE.CanvasTexture
  cloudsGroup: THREE.Group
}

function tagPickable(obj: THREE.Object3D, kind: InteractableInfo['kind'], id: string, label: string) {
  obj.userData.interactable = { kind, id, label }
}

export function buildStaticOffice(scene: THREE.Scene): StaticOfficeBuildResult {
  const colliders: AABB[] = []
  const pickables: THREE.Object3D[] = []
  const interactables: InteractableInfo[] = []

  const woodTex = createWoodFloorTexture()
  const tileTex = createLightTileTexture()
  const contactShadowTex = createContactShadowTexture()
  const skyTex = createDaylightSkyTexture()

  // 1. Stylized Daylight Sky Dome & Exterior City Skyline
  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(130, 24, 16),
    new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, depthWrite: false })
  )
  scene.add(skyDome)

  // Exterior ground horizon plane
  const groundOuter = new THREE.Mesh(
    new THREE.PlaneGeometry(240, 240),
    new THREE.MeshStandardMaterial({ color: 0xcbe0cc, roughness: 0.95 })
  )
  groundOuter.rotation.x = -Math.PI / 2
  groundOuter.position.y = -0.18
  groundOuter.matrixAutoUpdate = false
  groundOuter.updateMatrix()
  scene.add(groundOuter)

  // Instanced stylized pastel city skyline buildings outside windows
  const cityGeo = new THREE.BoxGeometry(1, 1, 1)
  const cityMat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.05 })
  const buildingCoords: [number, number, number, number, number, number][] = [
    [-34, -36, 7, 18, 7, 0xdbe7f3],
    [-22, -38, 9, 26, 8, 0xcbd9ea],
    [-8, -40, 8, 22, 8, 0xe3ecf5],
    [6, -39, 10, 30, 9, 0xd0dfee],
    [22, -37, 8, 19, 8, 0xdfe8f2],
    [35, -34, 9, 24, 8, 0xc7d7e8],
    [-38, -20, 8, 20, 8, 0xd7e4f2],
    [-40, -6, 9, 28, 8, 0xc8d8ea],
    [-39, 10, 7, 16, 7, 0xe2ebf4],
    [-36, 24, 8, 22, 8, 0xd1dfee],
    [38, -14, 8, 21, 8, 0xdbe6f2],
    [40, 6, 9, 25, 8, 0xcbd9ea],
  ]
  const cityMesh = new THREE.InstancedMesh(cityGeo, cityMat, buildingCoords.length)
  const dummy = new THREE.Object3D()
  const tmpColor = new THREE.Color()
  buildingCoords.forEach(([x, z, w, h, d, hex], idx) => {
    dummy.position.set(x, h / 2 - 0.2, z)
    dummy.scale.set(w, h, d)
    dummy.rotation.set(0, 0, 0)
    dummy.updateMatrix()
    cityMesh.setMatrixAt(idx, dummy.matrix)
    cityMesh.setColorAt(idx, tmpColor.setHex(hex))
  })
  cityMesh.instanceMatrix.needsUpdate = true
  if (cityMesh.instanceColor) cityMesh.instanceColor.needsUpdate = true
  scene.add(cityMesh)

  // Floating low-poly clouds outside windows
  const cloudsGroup = new THREE.Group()
  const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 })
  const cloudGeo = new THREE.SphereGeometry(2.4, 8, 6)
  const cloudSpots = [
    [-25, 22, -48],
    [8, 25, -52],
    [32, 20, -45],
    [-46, 21, -8],
    [-48, 24, 16],
  ]
  for (const [cx, cy, cz] of cloudSpots) {
    const cg = new THREE.Group()
    cg.position.set(cx, cy, cz)
    const c1 = new THREE.Mesh(cloudGeo, cloudMat)
    c1.scale.set(1.6, 0.7, 0.9)
    const c2 = new THREE.Mesh(cloudGeo, cloudMat)
    c2.position.set(2.2, -0.2, 0.3)
    c2.scale.set(1.1, 0.55, 0.8)
    const c3 = new THREE.Mesh(cloudGeo, cloudMat)
    c3.position.set(-2.0, -0.3, -0.2)
    c3.scale.set(1.0, 0.5, 0.75)
    cg.add(c1, c2, c3)
    cloudsGroup.add(cg)
  }
  scene.add(cloudsGroup)

  // 2. Office Floor (Main Office warm oak wood + Hallway/PM/Meeting light architectural tile)
  const mainFloorMat = new THREE.MeshStandardMaterial({
    map: woodTex,
    roughness: 0.78,
    metalness: 0.04,
  })
  const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(40, 32), mainFloorMat)
  floorMesh.rotation.x = -Math.PI / 2
  floorMesh.receiveShadow = true
  floorMesh.name = 'office-floor'
  scene.add(floorMesh)

  // Tile zones overlaid seamlessly at y = 0.008
  const tileMat = new THREE.MeshStandardMaterial({
    map: tileTex,
    roughness: 0.62,
    metalness: 0.05,
  })
  const addTileZone = (x: number, z: number, w: number, d: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), tileMat)
    m.rotation.x = -Math.PI / 2
    m.position.set(x, 0.008, z)
    m.receiveShadow = true
    m.matrixAutoUpdate = false
    m.updateMatrix()
    scene.add(m)
  }
  // North Hallway & Task Board zone
  addTileZone(0, -13.1, 39.6, 5.4)
  // East Corridor + PM Office + Meeting Room floor
  addTileZone(13.2, 0.2, 13.2, 31.2)

  // 3. Outer Architectural Walls & Panoramic Windows
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xf7f5f0, roughness: 0.88 })
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.35 })
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xd9f0ff,
    transparent: true,
    opacity: 0.26,
    roughness: 0.08,
    metalness: 0.05,
    side: THREE.DoubleSide,
  })

  const wallH = OFFICE_BOUNDS.wallHeight
  const addStaticBox = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    opts?: { castShadow?: boolean; receiveShadow?: boolean; collide?: boolean; label?: string }
  ) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
    mesh.position.set(x, y, z)
    mesh.castShadow = opts?.castShadow ?? true
    mesh.receiveShadow = opts?.receiveShadow ?? true
    mesh.matrixAutoUpdate = false
    mesh.updateMatrix()
    scene.add(mesh)
    if (opts?.collide) {
      colliders.push({
        minX: x - w / 2,
        maxX: x + w / 2,
        minZ: z - d / 2,
        maxZ: z + d / 2,
        label: opts.label,
      })
    }
    return mesh
  }

  // East wall (solid architectural wall behind PM Office & Meeting Room)
  addStaticBox(20, wallH / 2, 0, 0.4, wallH, 32.4, wallMat)
  // South wall (solid lower + panoramic ribbon window)
  addStaticBox(0, 0.55, 16, 40.4, 1.1, 0.4, wallMat)
  addStaticBox(0, wallH - 0.35, 16, 40.4, 0.7, 0.4, wallMat)
  addStaticBox(0, 2.75, 16, 39.8, 3.3, 0.08, glassMat, { castShadow: false, receiveShadow: false })

  // North wall (panoramic windows left & right, solid feature wall behind Task Board x: -3.2..6.8)
  addStaticBox(1.8, wallH / 2, -16, 10.6, wallH, 0.45, wallMat) // Task board backing wall
  addStaticBox(-11.7, 0.55, -16, 16.6, 1.1, 0.4, wallMat) // NW sill
  addStaticBox(-11.7, wallH - 0.35, -16, 16.6, 0.7, 0.4, wallMat) // NW header
  addStaticBox(-11.7, 2.75, -16, 16.4, 3.3, 0.08, glassMat, { castShadow: false, receiveShadow: false })
  addStaticBox(13.5, 0.55, -16, 13.0, 1.1, 0.4, wallMat) // NE sill
  addStaticBox(13.5, wallH - 0.35, -16, 13.0, 0.7, 0.4, wallMat) // NE header
  addStaticBox(13.5, 2.75, -16, 12.8, 3.3, 0.08, glassMat, { castShadow: false, receiveShadow: false })

  // West wall (panoramic window wall overlooking city)
  addStaticBox(-20, 0.55, 0, 0.4, 1.1, 32.4, wallMat)
  addStaticBox(-20, wallH - 0.35, 0, 0.4, 0.7, 32.4, wallMat)
  addStaticBox(-20, 2.75, 0, 0.08, 3.3, 31.8, glassMat, { castShadow: false, receiveShadow: false })

  // Window mullions (instanced)
  const mullionGeo = new THREE.BoxGeometry(0.12, 3.4, 0.14)
  const mullionCoords: [number, number, number][] = [
    [-16, 2.75, -15.95],
    [-10, 2.75, -15.95],
    [-4.2, 2.75, -15.95],
    [10, 2.75, -15.95],
    [15, 2.75, -15.95],
    [-19.95, 2.75, -10],
    [-19.95, 2.75, -3],
    [-19.95, 2.75, 4],
    [-19.95, 2.75, 11],
    [-12, 2.75, 15.95],
    [0, 2.75, 15.95],
    [12, 2.75, 15.95],
  ]
  const mullionInst = new THREE.InstancedMesh(mullionGeo, trimMat, mullionCoords.length)
  mullionCoords.forEach(([x, y, z], i) => {
    dummy.position.set(x, y, z)
    dummy.scale.set(1, 1, 1)
    dummy.rotation.set(0, 0, 0)
    dummy.updateMatrix()
    mullionInst.setMatrixAt(i, dummy.matrix)
  })
  mullionInst.instanceMatrix.needsUpdate = true
  scene.add(mullionInst)

  // Sleek perimeter architectural LED cove light strips (mounted flush on outer wall headers, never obstructing camera sightlines!)
  const lightBarGeo = new THREE.BoxGeometry(5.5, 0.08, 0.14)
  const lightBarMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfff8e7,
    emissiveIntensity: 0.85,
    roughness: 0.2,
  })
  const lightPlacements: [number, number, number][] = [
    [-14.5, -15.68, 0],
    [-8.0, -15.68, 0],
    [13.5, -15.68, 0],
    [-19.68, -9.5, Math.PI / 2],
    [-19.68, 0.5, Math.PI / 2],
    [-19.68, 10.5, Math.PI / 2],
    [19.68, -10.2, Math.PI / 2],
    [19.68, 7.8, Math.PI / 2],
    [-11.0, 15.68, 0],
    [4.0, 15.68, 0],
  ]
  const ceilingLights = new THREE.InstancedMesh(lightBarGeo, lightBarMat, lightPlacements.length)
  lightPlacements.forEach(([x, z, rotY], i) => {
    dummy.position.set(x, 4.42, z)
    dummy.scale.set(1, 1, 1)
    dummy.rotation.set(0, rotY, 0)
    dummy.updateMatrix()
    ceilingLights.setMatrixAt(i, dummy.matrix)
  })
  ceilingLights.instanceMatrix.needsUpdate = true
  scene.add(ceilingLights)

  // =========================================================================
  // ZONE 4: 3D KANBAN TASK BOARD (Central North Hallway Feature Wall)
  // =========================================================================
  const taskBoardCanvas = document.createElement('canvas')
  taskBoardCanvas.width = 1024
  taskBoardCanvas.height = 448
  drawTaskBoardCanvas(taskBoardCanvas, [], [])
  const taskBoardTexture = new THREE.CanvasTexture(taskBoardCanvas)
  taskBoardTexture.colorSpace = THREE.SRGBColorSpace
  taskBoardTexture.anisotropy = 2

  const boardFrameMat = new THREE.MeshStandardMaterial({ color: 0xb47b48, roughness: 0.65 })
  const boardGroup = new THREE.Group()
  boardGroup.position.set(1.8, 2.15, -15.65)
  scene.add(boardGroup)

  const frameMesh = new THREE.Mesh(new THREE.BoxGeometry(7.2, 3.1, 0.18), boardFrameMat)
  frameMesh.castShadow = true
  frameMesh.receiveShadow = true
  boardGroup.add(frameMesh)

  const boardFace = new THREE.Mesh(
    new THREE.PlaneGeometry(6.85, 2.85),
    new THREE.MeshStandardMaterial({
      map: taskBoardTexture,
      roughness: 0.4,
      emissive: 0xffffff,
      emissiveMap: taskBoardTexture,
      emissiveIntensity: 0.14,
    })
  )
  boardFace.position.z = 0.11
  boardGroup.add(boardFace)

  // Subtle floor mat in front of Task Board
  const boardRug = new THREE.Mesh(
    new THREE.PlaneGeometry(7.4, 2.2),
    new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.92 })
  )
  boardRug.rotation.x = -Math.PI / 2
  boardRug.position.set(1.8, 0.014, -13.6)
  boardRug.receiveShadow = true
  scene.add(boardRug)

  tagPickable(frameMesh, 'task_board', 'task_board', 'Task Board (Kanban)')
  tagPickable(boardFace, 'task_board', 'task_board', 'Task Board (Kanban)')
  pickables.push(frameMesh, boardFace)
  interactables.push({
    kind: 'task_board',
    id: 'task_board',
    label: t('interactTaskBoard'),
    position: { x: 1.8, y: 1.4, z: -14.2 },
  })

  // =========================================================================
  // ZONE 3: PROJECT MANAGER EXECUTIVE OFFICE (NE Corner: X 8..19.5, Z -15.5..-4.5)
  // =========================================================================
  const addGlassPartition = (x: number, z: number, w: number, d: number, collide = true) => {
    const h = 3.4
    // Bottom kick rail
    addStaticBox(x, 0.12, z, w, 0.24, d, trimMat, { collide, label: 'Glass Partition' })
    // Top frame rail
    addStaticBox(x, h, z, w, 0.14, d, trimMat)
    // Glass pane
    const pane = new THREE.Mesh(new THREE.BoxGeometry(w, h - 0.3, d), glassMat)
    pane.position.set(x, h / 2 + 0.05, z)
    pane.matrixAutoUpdate = false
    pane.updateMatrix()
    scene.add(pane)
  }

  // PM Office West glass wall (X = 8, Z: -15.8 .. -11.4; wide open corner entrance on SW for unobstructed sightlines & walk-in)
  addGlassPartition(8.0, -13.6, 0.14, 4.4)
  // PM Office South glass wall (Z = -4.5, X: 14.2 .. 19.8; wide corner entrance at X: 8..14.2)
  addGlassPartition(17.0, -4.5, 5.6, 0.14)

  // PM Office warm woven carpet rug
  const pmRug = new THREE.Mesh(
    new THREE.PlaneGeometry(8.5, 7.6),
    new THREE.MeshStandardMaterial({ color: 0xe7dfd3, roughness: 0.94 })
  )
  pmRug.rotation.x = -Math.PI / 2
  pmRug.position.set(14.2, 0.015, -10.2)
  pmRug.receiveShadow = true
  scene.add(pmRug)

  // Executive Walnut L-Desk
  const walnutMat = new THREE.MeshStandardMaterial({ color: 0x6f4e37, roughness: 0.55 })
  const pmDeskMain = addStaticBox(14.2, 0.42, -10.4, 3.2, 0.84, 1.25, walnutMat, {
    collide: true,
    label: 'PM Desk',
  })
  const pmDeskSide = addStaticBox(15.4, 0.42, -9.1, 0.95, 0.84, 1.8, walnutMat, {
    collide: true,
    label: 'PM Desk',
  })
  // Executive glowing console monitor on PM desk (small prop: no shadow cast)
  const pmMonitor = new THREE.Mesh(
    new THREE.BoxGeometry(1.15, 0.58, 0.08),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3, metalness: 0.5 })
  )
  pmMonitor.position.set(14.0, 1.22, -10.55)
  scene.add(pmMonitor)

  const pmChair = new THREE.Mesh(
    new THREE.BoxGeometry(0.75, 1.15, 0.72),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55 })
  )
  pmChair.position.set(14.1, 0.65, -11.75)
  pmChair.castShadow = true
  scene.add(pmChair)

  // Executive Overview Wall Screen on East Wall (X = 19.65, lean 768×432 VRAM)
  const pmScreenCanvas = document.createElement('canvas')
  pmScreenCanvas.width = 768
  pmScreenCanvas.height = 432
  drawPmOverviewCanvas(
    pmScreenCanvas,
    {
      totalProjects: 0,
      activeProjects: 0,
      totalAgents: 0,
      onlineAgents: 0,
      workingAgents: 0,
      errorAgents: 0,
      tasksByStatus: { pending: 0, in_progress: 0, review: 0, completed: 0, failed: 0 },
      activeMeetings: 0,
      adapters: [],
      alerts: [],
    },
    []
  )
  const pmScreenTexture = new THREE.CanvasTexture(pmScreenCanvas)
  pmScreenTexture.colorSpace = THREE.SRGBColorSpace
  pmScreenTexture.anisotropy = 2

  const pmWallFrame = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 2.55, 4.4),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.4 })
  )
  pmWallFrame.position.set(19.72, 2.35, -10.2)
  scene.add(pmWallFrame)

  const pmWallFace = new THREE.Mesh(
    new THREE.PlaneGeometry(4.15, 2.3),
    new THREE.MeshStandardMaterial({
      map: pmScreenTexture,
      emissive: 0xffffff,
      emissiveMap: pmScreenTexture,
      emissiveIntensity: 0.25,
      roughness: 0.35,
    })
  )
  pmWallFace.rotation.y = -Math.PI / 2
  pmWallFace.position.set(19.62, 2.35, -10.2)
  scene.add(pmWallFace)

  tagPickable(pmDeskMain, 'pm_office', 'pm_office', 'Project Manager Office')
  tagPickable(pmDeskSide, 'pm_office', 'pm_office', 'Project Manager Office')
  tagPickable(pmMonitor, 'pm_office', 'pm_office', 'Project Manager Office')
  tagPickable(pmWallFace, 'pm_office', 'pm_office', 'Project Manager Overview')
  pickables.push(pmDeskMain, pmDeskSide, pmMonitor, pmWallFace)
  interactables.push({
    kind: 'pm_office',
    id: 'pm_office',
    label: t('interactPmOffice'),
    position: { x: 13.6, y: 1.2, z: -9.4 },
  })

  // =========================================================================
  // ZONE 4: MEETING ROOM (SE Corner: X 8..19.5, Z 1.5..15.2)
  // =========================================================================
  // North glass wall (Z = 1.5, X: 8..19.8)
  addGlassPartition(13.9, 1.5, 11.8, 0.14)
  // West glass walls with wide double doorway at Z: 5.8..9.8
  addGlassPartition(8.0, 3.65, 0.14, 4.3)
  addGlassPartition(8.0, 12.8, 0.14, 6.0)

  // Meeting Room rug
  const meetingRug = new THREE.Mesh(
    new THREE.PlaneGeometry(8.8, 10.6),
    new THREE.MeshStandardMaterial({ color: 0xdfe9f3, roughness: 0.92 })
  )
  meetingRug.rotation.x = -Math.PI / 2
  meetingRug.position.set(MEETING_TABLE_CENTER.x, 0.015, MEETING_TABLE_CENTER.z)
  meetingRug.receiveShadow = true
  scene.add(meetingRug)

  // Long oval conference table (scaled cylinder top + pedestal legs)
  const tableTopMat = new THREE.MeshStandardMaterial({ color: 0xdcb98a, roughness: 0.55 })
  const tableTop = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.75, 0.12, 24), tableTopMat)
  tableTop.scale.set(1.0, 1.0, 1.65)
  tableTop.position.set(MEETING_TABLE_CENTER.x, 0.78, MEETING_TABLE_CENTER.z)
  tableTop.castShadow = true
  tableTop.receiveShadow = true
  scene.add(tableTop)

  const tableBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.42, 0.55, 0.74, 14),
    trimMat
  )
  tableBase.position.set(MEETING_TABLE_CENTER.x, 0.37, MEETING_TABLE_CENTER.z - 1.2)
  tableBase.castShadow = true
  const tableBase2 = tableBase.clone()
  tableBase2.position.z = MEETING_TABLE_CENTER.z + 1.2
  scene.add(tableBase, tableBase2)

  // Meeting table AABB collider
  colliders.push({
    minX: MEETING_TABLE_CENTER.x - 1.85,
    maxX: MEETING_TABLE_CENTER.x + 1.85,
    minZ: MEETING_TABLE_CENTER.z - 2.95,
    maxZ: MEETING_TABLE_CENTER.z + 2.95,
    label: 'Conference Table',
  })

  // Stylized multi-part instanced ergonomic conference chairs around the oval table (8 chairs)
  const chairCount = 8
  const chairBaseGeo = new THREE.CylinderGeometry(0.05, 0.24, 0.42, 10)
  const chairCushionGeo = new THREE.BoxGeometry(0.52, 0.09, 0.48)
  const chairBackGeo = new THREE.BoxGeometry(0.48, 0.54, 0.08)
  const chairArmGeo = new THREE.BoxGeometry(0.07, 0.18, 0.38)

  const chairBaseMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.35, metalness: 0.55 })
  const chairFabricMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.72 })
  const chairBackMat = new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.68 })

  const baseInst = new THREE.InstancedMesh(chairBaseGeo, chairBaseMat, chairCount)
  const seatInst = new THREE.InstancedMesh(chairCushionGeo, chairFabricMat, chairCount)
  const backInst = new THREE.InstancedMesh(chairBackGeo, chairBackMat, chairCount)
  const armInst = new THREE.InstancedMesh(chairArmGeo, chairBaseMat, chairCount * 2)
  seatInst.castShadow = true
  backInst.castShadow = true

  const localPivot = new THREE.Object3D()
  const childDummy = new THREE.Object3D()
  for (let i = 0; i < chairCount; i++) {
    const angle = (i / chairCount) * Math.PI * 2 + Math.PI * 0.5
    const cx = MEETING_TABLE_CENTER.x + Math.cos(angle) * 2.55
    const cz = MEETING_TABLE_CENTER.z + Math.sin(angle) * 3.5
    const faceTableYaw = Math.atan2(MEETING_TABLE_CENTER.x - cx, MEETING_TABLE_CENTER.z - cz)

    localPivot.position.set(cx, 0, cz)
    localPivot.rotation.set(0, faceTableYaw, 0)
    localPivot.updateMatrix()

    // Base stem
    childDummy.position.set(0, 0.21, 0)
    childDummy.rotation.set(0, 0, 0)
    childDummy.scale.set(1, 1, 1)
    childDummy.updateMatrix()
    baseInst.setMatrixAt(i, localPivot.matrix.clone().multiply(childDummy.matrix))

    // Seat cushion
    childDummy.position.set(0, 0.45, 0)
    childDummy.rotation.set(0, 0, 0)
    childDummy.updateMatrix()
    seatInst.setMatrixAt(i, localPivot.matrix.clone().multiply(childDummy.matrix))

    // Slightly reclined backrest (at -Z relative to facing the table)
    childDummy.position.set(0, 0.76, -0.22)
    childDummy.rotation.set(-0.14, 0, 0)
    childDummy.updateMatrix()
    backInst.setMatrixAt(i, localPivot.matrix.clone().multiply(childDummy.matrix))

    // Left & right armrests
    childDummy.position.set(-0.26, 0.58, -0.02)
    childDummy.rotation.set(0, 0, 0)
    childDummy.updateMatrix()
    armInst.setMatrixAt(i * 2, localPivot.matrix.clone().multiply(childDummy.matrix))

    childDummy.position.set(0.26, 0.58, -0.02)
    childDummy.rotation.set(0, 0, 0)
    childDummy.updateMatrix()
    armInst.setMatrixAt(i * 2 + 1, localPivot.matrix.clone().multiply(childDummy.matrix))
  }
  baseInst.instanceMatrix.needsUpdate = true
  seatInst.instanceMatrix.needsUpdate = true
  backInst.instanceMatrix.needsUpdate = true
  armInst.instanceMatrix.needsUpdate = true
  scene.add(baseInst, seatInst, backInst, armInst)

  // Center conference table details: sleek conference speakerphone puck + subtle notebooks
  const puck = new THREE.Mesh(
    new THREE.CylinderGeometry(0.26, 0.3, 0.06, 14),
    trimMat
  )
  puck.position.set(MEETING_TABLE_CENTER.x, 0.87, MEETING_TABLE_CENTER.z)
  const puckLed = new THREE.Mesh(
    new THREE.TorusGeometry(0.18, 0.015, 6, 18),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
  )
  puckLed.rotation.x = Math.PI / 2
  puckLed.position.set(MEETING_TABLE_CENTER.x, 0.905, MEETING_TABLE_CENTER.z)
  scene.add(puck, puckLed)

  // Meeting Room Presentation Whiteboard on East Wall (lean 768×400 VRAM)
  const meetingScreenCanvas = document.createElement('canvas')
  meetingScreenCanvas.width = 768
  meetingScreenCanvas.height = 400
  drawMeetingScreenCanvas(meetingScreenCanvas, [])
  const meetingScreenTexture = new THREE.CanvasTexture(meetingScreenCanvas)
  meetingScreenTexture.colorSpace = THREE.SRGBColorSpace
  meetingScreenTexture.anisotropy = 2

  const meetingFrame = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.35, 4.5), boardFrameMat)
  meetingFrame.position.set(19.72, 2.25, MEETING_TABLE_CENTER.z)
  scene.add(meetingFrame)

  const meetingFace = new THREE.Mesh(
    new THREE.PlaneGeometry(4.25, 2.15),
    new THREE.MeshStandardMaterial({
      map: meetingScreenTexture,
      roughness: 0.35,
      emissive: 0xffffff,
      emissiveMap: meetingScreenTexture,
      emissiveIntensity: 0.12,
    })
  )
  meetingFace.rotation.y = -Math.PI / 2
  meetingFace.position.set(19.63, 2.25, MEETING_TABLE_CENTER.z)
  scene.add(meetingFace)

  tagPickable(tableTop, 'meeting_room', 'meeting_room', 'Meeting Room')
  tagPickable(meetingFace, 'meeting_room', 'meeting_room', 'Meeting Room')
  pickables.push(tableTop, meetingFace)
  interactables.push({
    kind: 'meeting_room',
    id: 'meeting_room',
    label: t('interactMeetingRoom'),
    position: { x: 10.6, y: 1.2, z: MEETING_TABLE_CENTER.z },
  })

  // =========================================================================
  // ZONE 5: LOUNGE, COFFEE BAR, BOOKSHELVES & POTTED PLANTS (SW & Accents)
  // =========================================================================
  // Cozy lounge rug
  const loungeRug = new THREE.Mesh(
    new THREE.PlaneGeometry(8.2, 5.4),
    new THREE.MeshStandardMaterial({ color: 0xfde8cd, roughness: 0.95 })
  )
  loungeRug.rotation.x = -Math.PI / 2
  loungeRug.position.set(-14.2, 0.014, 12.2)
  loungeRug.receiveShadow = true
  scene.add(loungeRug)

  // Pastel low-poly sofas
  const sofaMat = new THREE.MeshStandardMaterial({ color: 0x5b8fb9, roughness: 0.85 })
  // South sofa
  addStaticBox(-14.5, 0.32, 14.3, 3.8, 0.64, 1.05, sofaMat, { collide: true, label: 'Lounge Sofa' })
  addStaticBox(-14.5, 0.72, 14.68, 3.8, 0.62, 0.3, sofaMat)
  // West sofa
  addStaticBox(-18.2, 0.32, 12.0, 1.05, 0.64, 3.2, sofaMat, { collide: true, label: 'Lounge Sofa' })
  addStaticBox(-18.58, 0.72, 12.0, 0.3, 0.62, 3.2, sofaMat)
  // Low coffee table
  addStaticBox(-14.8, 0.25, 12.1, 1.9, 0.42, 1.1, tableTopMat, { collide: true, label: 'Coffee Table' })

  // Espresso Coffee Bar Counter (South-Center: X: -7.5..-2.2, Z: 14.2)
  const counterMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45 })
  const counterTopMat = new THREE.MeshStandardMaterial({ color: 0x9c6644, roughness: 0.55 })
  addStaticBox(-4.8, 0.52, 14.5, 4.6, 1.04, 1.15, counterMat, { collide: true, label: 'Coffee Bar' })
  addStaticBox(-4.8, 1.08, 14.5, 4.75, 0.1, 1.25, counterTopMat)
  // Espresso machine
  addStaticBox(-5.8, 1.42, 14.5, 0.72, 0.58, 0.55, trimMat)
  // Ceramic mugs
  const mugMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.35 })
  const mug1 = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.06, 0.14, 10), mugMat)
  mug1.position.set(-4.3, 1.2, 14.4)
  const mug2 = mug1.clone()
  mug2.position.set(-4.0, 1.2, 14.55)
  scene.add(mug1, mug2)

  // Bookshelves along South-East lounge edge (28 books batched into 1 InstancedMesh draw call!)
  const shelfMat = new THREE.MeshStandardMaterial({ color: 0xb07d4f, roughness: 0.7 })
  addStaticBox(2.2, 1.25, 15.15, 2.8, 2.5, 0.65, shelfMat, { collide: true, label: 'Bookshelf' })
  const bookColors = [0xef4444, 0x3b82f6, 0x10b981, 0xf59e0b, 0x8b5cf6]
  const bookInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.24, 0.34, 0.34),
    new THREE.MeshStandardMaterial({ roughness: 0.7 }),
    28
  )
  let bookIdx = 0
  for (let row = 0; row < 4; row++) {
    for (let b = 0; b < 7; b++) {
      dummy.position.set(1.15 + b * 0.34, 0.45 + row * 0.55, 15.05)
      dummy.rotation.set(0, 0, 0)
      dummy.scale.set(1, 1, 1)
      dummy.updateMatrix()
      bookInst.setMatrixAt(bookIdx, dummy.matrix)
      bookInst.setColorAt(bookIdx, tmpColor.setHex(bookColors[(row + b) % bookColors.length]))
      bookIdx += 1
    }
  }
  bookInst.instanceMatrix.needsUpdate = true
  if (bookInst.instanceColor) bookInst.instanceColor.needsUpdate = true
  scene.add(bookInst)

  // Instanced Potted Office Plants (ceramic pot + low-poly foliage crown; no shadow cast on small plants)
  const plantLocations: [number, number][] = [
    [-18.6, -14.4],
    [-4.8, -14.4],
    [6.6, -14.4],
    [18.4, -14.4],
    [18.4, -5.6],
    [18.4, 2.8],
    [18.4, 14.3],
    [6.6, 14.4],
    [-9.2, 14.4],
    [-18.6, 6.2],
  ]
  const potGeo = new THREE.CylinderGeometry(0.34, 0.25, 0.58, 10)
  const potMat = new THREE.MeshStandardMaterial({ color: 0xe6e1d6, roughness: 0.7 })
  const leafGeo = new THREE.DodecahedronGeometry(0.56, 0)
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x3d9970, roughness: 0.8 })

  const potInst = new THREE.InstancedMesh(potGeo, potMat, plantLocations.length)
  const leafInst = new THREE.InstancedMesh(leafGeo, leafMat, plantLocations.length)

  plantLocations.forEach(([px, pz], i) => {
    dummy.position.set(px, 0.29, pz)
    dummy.scale.set(1, 1, 1)
    dummy.rotation.set(0, 0, 0)
    dummy.updateMatrix()
    potInst.setMatrixAt(i, dummy.matrix)

    dummy.position.set(px, 1.05, pz)
    dummy.scale.set(1.0, 1.25, 1.0)
    dummy.rotation.set(0, i * 0.8, 0)
    dummy.updateMatrix()
    leafInst.setMatrixAt(i, dummy.matrix)

    colliders.push({
      minX: px - 0.45,
      maxX: px + 0.45,
      minZ: pz - 0.45,
      maxZ: pz + 0.45,
      label: 'Plant',
    })
  })
  potInst.instanceMatrix.needsUpdate = true
  leafInst.instanceMatrix.needsUpdate = true
  scene.add(potInst, leafInst)

  // Cozy central studio welcome accent rug (placed cleanly in South-Central promenade clear of 4x3 pod grid & lounge)
  const welcomeRugOuter = new THREE.Mesh(
    new THREE.PlaneGeometry(6.4, 3.2),
    new THREE.MeshStandardMaterial({ color: 0xe2ece9, roughness: 0.95 })
  )
  welcomeRugOuter.rotation.x = -Math.PI / 2
  welcomeRugOuter.position.set(-2.0, 0.011, 7.6)
  welcomeRugOuter.receiveShadow = true
  const welcomeRugInner = new THREE.Mesh(
    new THREE.PlaneGeometry(5.6, 2.4),
    new THREE.MeshStandardMaterial({ color: 0xf6f4ee, roughness: 0.95 })
  )
  welcomeRugInner.rotation.x = -Math.PI / 2
  welcomeRugInner.position.set(-2.0, 0.014, 7.6)
  welcomeRugInner.receiveShadow = true
  scene.add(welcomeRugOuter, welcomeRugInner)

  // Modern office water cooler near South-East coffee bar / hallway (secondary prop: no shadow cast)
  addStaticBox(5.2, 0.52, 14.9, 0.52, 1.04, 0.52, counterMat, {
    castShadow: false,
    collide: true,
    label: 'Water Cooler',
  })
  const coolerJug = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.18, 0.44, 12),
    new THREE.MeshPhysicalMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.65, roughness: 0.1 })
  )
  coolerJug.position.set(5.2, 1.26, 14.9)
  scene.add(coolerJug)

  // Low wooden planter boxes + batched bushes (1 InstancedMesh draw call, no shadow cast on small greenery)
  const planterWoodMat = new THREE.MeshStandardMaterial({ color: 0xc2956b, roughness: 0.72 })
  const bushMat = new THREE.MeshStandardMaterial({ color: 0x4ca97e, roughness: 0.82 })
  const planterSpots: [number, number, number, number][] = [
    [-7.8, -10.7, 2.2, 0.55],
    [6.4, -10.7, 1.8, 0.55],
    [6.4, 1.5, 0.55, 2.2],
  ]
  const bushCoords: [number, number][] = []
  for (const [px, pz, pw, pd] of planterSpots) {
    addStaticBox(px, 0.28, pz, pw, 0.56, pd, planterWoodMat, {
      castShadow: false,
      collide: true,
      label: 'Planter',
    })
    const count = Math.max(2, Math.round(Math.max(pw, pd) * 1.4))
    for (let k = 0; k < count; k++) {
      const frac = count === 1 ? 0 : k / (count - 1) - 0.5
      const bx = px + (pw > pd ? frac * (pw - 0.5) : 0)
      const bz = pz + (pd >= pw ? frac * (pd - 0.5) : 0)
      bushCoords.push([bx, bz])
    }
  }
  const bushInst = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.28, 0), bushMat, bushCoords.length)
  bushCoords.forEach(([bx, bz], i) => {
    dummy.position.set(bx, 0.72, bz)
    dummy.rotation.set(0, i * 0.7, 0)
    dummy.scale.set(1, 1, 1)
    dummy.updateMatrix()
    bushInst.setMatrixAt(i, dummy.matrix)
  })
  bushInst.instanceMatrix.needsUpdate = true
  scene.add(bushInst)

  // Framed architectural geometric art prints on East wall (PM Office & Meeting Room)
  const addArtFrame = (x: number, y: number, z: number, rotY: number, palette: [string, string, string]) => {
    const ac = document.createElement('canvas')
    ac.width = 256
    ac.height = 320
    const actx = ac.getContext('2d')!
    actx.fillStyle = '#faf8f5'
    actx.fillRect(0, 0, 256, 320)
    actx.fillStyle = palette[0]
    actx.beginPath(); actx.arc(128, 120, 68, 0, Math.PI * 2); actx.fill()
    actx.fillStyle = palette[1]
    actx.fillRect(42, 168, 172, 92)
    actx.fillStyle = palette[2]
    actx.beginPath(); actx.moveTo(42, 260); actx.lineTo(140, 140); actx.lineTo(214, 260); actx.closePath(); actx.fill()
    const atex = new THREE.CanvasTexture(ac)
    atex.colorSpace = THREE.SRGBColorSpace

    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.05, 1.32, 0.06), boardFrameMat)
    frame.position.set(x, y, z)
    frame.rotation.y = rotY
    const print = new THREE.Mesh(
      new THREE.PlaneGeometry(0.92, 1.18),
      new THREE.MeshStandardMaterial({ map: atex, roughness: 0.5 })
    )
    print.position.set(0, 0, 0.036)
    frame.add(print)
    scene.add(frame)
  }
  addArtFrame(19.72, 2.35, -6.2, -Math.PI / 2, ['#38bdf8', '#fde68a', '#0f172a'])
  addArtFrame(19.72, 2.35, 12.1, -Math.PI / 2, ['#fb923c', '#a7f3d0', '#1e293b'])
  addArtFrame(-2.75, 2.35, -15.72, 0, ['#60a5fa', '#fcd34d', '#334155'])

  // Architectural Zone Wall Plaques (mounted flush on solid interior walls — zero floating or obstruction!)
  const makeZonePlaque = (text: string, accent: string, x: number, y: number, z: number, rotY = 0) => {
    const c = document.createElement('canvas')
    c.width = 512
    c.height = 112
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#0f172a'
    ctx.fillRect(0, 0, 512, 112)
    ctx.fillStyle = accent
    ctx.fillRect(0, 0, 18, 112)
    ctx.fillStyle = '#ffffff'
    ctx.font = '700 40px -apple-system, sans-serif'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, 40, 58)
    const tex = new THREE.CanvasTexture(c)
    tex.colorSpace = THREE.SRGBColorSpace
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(2.5, 0.52, 0.08),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35 })
    )
    mesh.position.set(x, y, z)
    mesh.rotation.y = rotY
    mesh.matrixAutoUpdate = false
    mesh.updateMatrix()
    scene.add(mesh)
  }

  // Mounted cleanly above each zone's feature screen on the solid East architectural wall & South header beam
  makeZonePlaque('PM OFFICE', '#f59e0b', 19.72, 4.02, -10.2, -Math.PI / 2)
  makeZonePlaque('MEETING ROOM', '#0ea5e9', 19.72, 3.88, 7.8, -Math.PI / 2)
  makeZonePlaque('COFFEE LOUNGE', '#f97316', -4.8, 4.35, 15.72, Math.PI)

  return {
    colliders,
    pickables,
    interactables,
    floorMesh,
    contactShadowTex,
    taskBoardCanvas,
    taskBoardTexture,
    pmScreenCanvas,
    pmScreenTexture,
    meetingScreenCanvas,
    meetingScreenTexture,
    cloudsGroup,
  }
}

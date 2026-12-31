import * as THREE from 'three'
import type { AgentStatus } from '@shared/types'

export interface CharacterRig {
  root: THREE.Group
  bodyGroup: THREE.Group
  torso: THREE.Mesh
  headGroup: THREE.Group
  leftArm: THREE.Group
  rightArm: THREE.Group
  leftLeg: THREE.Group
  rightLeg: THREE.Group
  statusBeaconGroup: THREE.Group
  thinkingDots: THREE.Mesh[]
  completedRing: THREE.Mesh
  errorBeacon: THREE.Mesh
  offlineZ: THREE.Mesh
  shirtMaterial: THREE.MeshStandardMaterial
  baseShirtColor: THREE.Color
}

function markSharedGeo<T extends THREE.BufferGeometry>(geo: T): T {
  geo.userData.shared = true
  return geo
}

function markSharedMat<T extends THREE.Material>(mat: T): T {
  mat.userData.shared = true
  return mat
}

// Pooled low-poly geometries reused across ALL characters (never disposed per-character!)
const SHARED_GEO = {
  torso: markSharedGeo(new THREE.BoxGeometry(0.46, 0.52, 0.28)),
  collar: markSharedGeo(new THREE.BoxGeometry(0.32, 0.07, 0.3)),
  backpack: markSharedGeo(new THREE.BoxGeometry(0.32, 0.34, 0.12)),
  playerBadge: markSharedGeo(new THREE.BoxGeometry(0.12, 0.14, 0.04)),
  agentIdCard: markSharedGeo(new THREE.BoxGeometry(0.1, 0.12, 0.03)),
  head: markSharedGeo(new THREE.BoxGeometry(0.38, 0.36, 0.36)),
  hairTop: markSharedGeo(new THREE.BoxGeometry(0.41, 0.12, 0.39)),
  eye: markSharedGeo(new THREE.BoxGeometry(0.05, 0.06, 0.02)),
  arm: markSharedGeo(new THREE.BoxGeometry(0.13, 0.42, 0.13)),
  hand: markSharedGeo(new THREE.BoxGeometry(0.11, 0.1, 0.11)),
  leg: markSharedGeo(new THREE.BoxGeometry(0.16, 0.44, 0.16)),
  shoe: markSharedGeo(new THREE.BoxGeometry(0.17, 0.09, 0.23)),
  headphoneBand: markSharedGeo(new THREE.TorusGeometry(0.22, 0.025, 6, 14, Math.PI)),
  headphoneCup: markSharedGeo(new THREE.CylinderGeometry(0.07, 0.07, 0.05, 10)),
  glassesRim: markSharedGeo(new THREE.BoxGeometry(0.34, 0.09, 0.04)),
  capBrim: markSharedGeo(new THREE.BoxGeometry(0.38, 0.04, 0.18)),
  dot: markSharedGeo(new THREE.SphereGeometry(0.045, 8, 8)),
  ring: markSharedGeo(new THREE.TorusGeometry(0.22, 0.032, 8, 16)),
  beacon: markSharedGeo(new THREE.OctahedronGeometry(0.12, 0)),
  shadowPlane: markSharedGeo(new THREE.PlaneGeometry(0.95, 0.95)),
}

// Pooled static character materials (reused across all 14+ agents & player!)
const SKIN_MATS = [0xffdfc4, 0xf5cba7, 0xe8be9e, 0xd4a373, 0xfbe2cc].map((color) =>
  markSharedMat(new THREE.MeshStandardMaterial({ color, roughness: 0.72 }))
)
const HAIR_MATS = [0x2c241e, 0x4a3525, 0x1e293b, 0x7c4a2d, 0xd97706].map((color) =>
  markSharedMat(new THREE.MeshStandardMaterial({ color, roughness: 0.78 }))
)
const SHARED_MATS = {
  playerHair: markSharedMat(new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.78 })),
  playerPants: markSharedMat(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8 })),
  agentPants: markSharedMat(new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.8 })),
  playerShoe: markSharedMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 })),
  agentShoe: markSharedMat(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.55 })),
  eye: markSharedMat(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3 })),
  playerCollar: markSharedMat(new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.7 })),
  agentCollar: markSharedMat(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.7 })),
  playerBadge: markSharedMat(new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.3, metalness: 0.4 })),
  playerPack: markSharedMat(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.65 })),
  agentIdCard: markSharedMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 })),
  headphone: markSharedMat(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.4 })),
  glasses: markSharedMat(new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.25, metalness: 0.6 })),
  playerCap: markSharedMat(new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.6 })),
  thinkingDot: markSharedMat(
    new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.55,
      roughness: 0.3,
    })
  ),
  completedRing: markSharedMat(
    new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x10b981,
      emissiveIntensity: 0.65,
      roughness: 0.25,
    })
  ),
  errorBeacon: markSharedMat(
    new THREE.MeshStandardMaterial({
      color: 0xf43f5e,
      emissive: 0xf43f5e,
      emissiveIntensity: 0.8,
      roughness: 0.25,
    })
  ),
  offlineZ: markSharedMat(
    new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      emissive: 0x64748b,
      emissiveIntensity: 0.2,
    })
  ),
}

const OFFLINE_TINT = new THREE.Color(0x64748b)

function getSharedShadowMat(contactShadowTex: THREE.Texture): THREE.MeshBasicMaterial {
  if (contactShadowTex.userData.sharedShadowMat instanceof THREE.MeshBasicMaterial) {
    return contactShadowTex.userData.sharedShadowMat
  }
  const mat = markSharedMat(
    new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      depthWrite: false,
    })
  )
  contactShadowTex.userData.sharedShadowMat = mat
  return mat
}

export function createCharacterRig(options: {
  shirtHex: string
  seed: number
  isPlayer?: boolean
  contactShadowTex: THREE.Texture
}): CharacterRig {
  const root = new THREE.Group()

  // Grounded contact shadow disc (shared material & geometry)
  const shadowMesh = new THREE.Mesh(SHARED_GEO.shadowPlane, getSharedShadowMat(options.contactShadowTex))
  shadowMesh.rotation.x = -Math.PI / 2
  shadowMesh.position.y = 0.015
  root.add(shadowMesh)

  const bodyGroup = new THREE.Group()
  root.add(bodyGroup)

  const baseShirtColor = new THREE.Color(options.shirtHex || '#3b82f6')
  // Per-character shirt material (allows offline dimming without affecting other agents)
  const shirtMaterial = new THREE.MeshStandardMaterial({
    color: baseShirtColor.clone(),
    roughness: 0.65,
    metalness: 0.05,
  })

  const skinMat = SKIN_MATS[Math.abs(options.seed) % SKIN_MATS.length]
  const hairMat = options.isPlayer
    ? SHARED_MATS.playerHair
    : HAIR_MATS[Math.abs(options.seed * 3) % HAIR_MATS.length]
  const pantsMat = options.isPlayer ? SHARED_MATS.playerPants : SHARED_MATS.agentPants
  const shoeMat = options.isPlayer ? SHARED_MATS.playerShoe : SHARED_MATS.agentShoe

  // Legs (pivot at hip y = 0.48)
  const makeLeg = (xOffset: number) => {
    const group = new THREE.Group()
    group.position.set(xOffset, 0.48, 0)
    const leg = new THREE.Mesh(SHARED_GEO.leg, pantsMat)
    leg.position.y = -0.22
    leg.castShadow = true
    group.add(leg)

    // Small shoes skip shadow-caster pass for lower shadow-map draw cost
    const shoe = new THREE.Mesh(SHARED_GEO.shoe, shoeMat)
    shoe.position.set(0, -0.44, 0.03)
    group.add(shoe)
    return group
  }

  const leftLeg = makeLeg(-0.12)
  const rightLeg = makeLeg(0.12)
  bodyGroup.add(leftLeg, rightLeg)

  // Torso (primary silhouette shadow caster)
  const torso = new THREE.Mesh(SHARED_GEO.torso, shirtMaterial)
  torso.position.y = 0.76
  torso.castShadow = true
  torso.receiveShadow = true
  bodyGroup.add(torso)

  // Crisp collar accent (no shadow cast needed)
  const collar = new THREE.Mesh(
    SHARED_GEO.collar,
    options.isPlayer ? SHARED_MATS.playerCollar : SHARED_MATS.agentCollar
  )
  collar.position.set(0, 1.0, 0)
  bodyGroup.add(collar)

  if (options.isPlayer) {
    const badge = new THREE.Mesh(SHARED_GEO.playerBadge, SHARED_MATS.playerBadge)
    badge.position.set(0.1, 0.82, 0.15)
    bodyGroup.add(badge)

    const pack = new THREE.Mesh(SHARED_GEO.backpack, SHARED_MATS.playerPack)
    pack.position.set(0, 0.78, -0.19)
    pack.castShadow = true
    bodyGroup.add(pack)
  } else {
    const idCard = new THREE.Mesh(SHARED_GEO.agentIdCard, SHARED_MATS.agentIdCard)
    idCard.position.set(-0.11, 0.82, 0.15)
    bodyGroup.add(idCard)
  }

  // Arms (pivot at shoulder y = 0.96)
  const makeArm = (xOffset: number) => {
    const group = new THREE.Group()
    group.position.set(xOffset, 0.96, 0)
    const sleeve = new THREE.Mesh(SHARED_GEO.arm, shirtMaterial)
    sleeve.position.y = -0.18
    sleeve.castShadow = true
    group.add(sleeve)

    const hand = new THREE.Mesh(SHARED_GEO.hand, skinMat)
    hand.position.y = -0.4
    group.add(hand)
    return group
  }

  const leftArm = makeArm(-0.31)
  const rightArm = makeArm(0.31)
  bodyGroup.add(leftArm, rightArm)

  // Head group (pivot at neck y = 1.05)
  const headGroup = new THREE.Group()
  headGroup.position.y = 1.05
  bodyGroup.add(headGroup)

  const head = new THREE.Mesh(SHARED_GEO.head, skinMat)
  head.position.y = 0.2
  head.castShadow = true
  headGroup.add(head)

  const hair = new THREE.Mesh(SHARED_GEO.hairTop, hairMat)
  hair.position.set(0, 0.39, -0.01)
  headGroup.add(hair)

  // Eyes (+Z is forward)
  const leftEye = new THREE.Mesh(SHARED_GEO.eye, SHARED_MATS.eye)
  leftEye.position.set(-0.09, 0.22, 0.185)
  const rightEye = new THREE.Mesh(SHARED_GEO.eye, SHARED_MATS.eye)
  rightEye.position.set(0.09, 0.22, 0.185)
  headGroup.add(leftEye, rightEye)

  // Distinct pooled accessories per character (no shadow cast)
  const accessoryKind = options.isPlayer ? 2 : Math.abs(options.seed) % 3
  if (accessoryKind === 0) {
    const band = new THREE.Mesh(SHARED_GEO.headphoneBand, SHARED_MATS.headphone)
    band.position.set(0, 0.28, 0)
    headGroup.add(band)

    const cupL = new THREE.Mesh(SHARED_GEO.headphoneCup, SHARED_MATS.headphone)
    cupL.rotation.z = Math.PI / 2
    cupL.position.set(-0.21, 0.22, 0)
    const cupR = cupL.clone()
    cupR.position.x = 0.21
    headGroup.add(cupL, cupR)
  } else if (accessoryKind === 1) {
    const glasses = new THREE.Mesh(SHARED_GEO.glassesRim, SHARED_MATS.glasses)
    glasses.position.set(0, 0.22, 0.19)
    headGroup.add(glasses)
  } else {
    const brim = new THREE.Mesh(
      SHARED_GEO.capBrim,
      options.isPlayer ? SHARED_MATS.playerCap : shirtMaterial
    )
    brim.position.set(0, 0.36, 0.2)
    headGroup.add(brim)
  }

  // Overhead status indicator effects (all pooled geometries & materials!)
  const statusBeaconGroup = new THREE.Group()
  statusBeaconGroup.position.set(0, 1.72, 0)
  bodyGroup.add(statusBeaconGroup)

  const thinkingDots: THREE.Mesh[] = []
  for (let i = 0; i < 3; i++) {
    const dot = new THREE.Mesh(SHARED_GEO.dot, SHARED_MATS.thinkingDot)
    dot.position.set((i - 1) * 0.16, 0, 0)
    dot.visible = false
    statusBeaconGroup.add(dot)
    thinkingDots.push(dot)
  }

  const completedRing = new THREE.Mesh(SHARED_GEO.ring, SHARED_MATS.completedRing)
  completedRing.rotation.x = Math.PI / 2
  completedRing.visible = false
  statusBeaconGroup.add(completedRing)

  const errorBeacon = new THREE.Mesh(SHARED_GEO.beacon, SHARED_MATS.errorBeacon)
  errorBeacon.visible = false
  statusBeaconGroup.add(errorBeacon)

  const offlineZ = new THREE.Mesh(SHARED_GEO.dot, SHARED_MATS.offlineZ)
  offlineZ.visible = false
  statusBeaconGroup.add(offlineZ)

  return {
    root,
    bodyGroup,
    torso,
    headGroup,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    statusBeaconGroup,
    thinkingDots,
    completedRing,
    errorBeacon,
    offlineZ,
    shirtMaterial,
    baseShirtColor,
  }
}

/** Procedural animation for the playable Manager avatar */
export function animatePlayerRig(
  rig: CharacterRig,
  elapsed: number,
  speedRatio: number,
  isSprinting: boolean,
  isAirborne: boolean
) {
  if (isAirborne) {
    rig.leftArm.rotation.x = -0.85
    rig.rightArm.rotation.x = -0.85
    rig.leftLeg.rotation.x = 0.45
    rig.rightLeg.rotation.x = -0.35
    rig.bodyGroup.position.y = 0
    rig.torso.rotation.x = 0.1
    return
  }

  if (speedRatio > 0.05) {
    const freq = isSprinting ? 13 : 8.5
    const amp = isSprinting ? 0.78 : 0.52
    const phase = elapsed * freq
    rig.leftLeg.rotation.x = Math.sin(phase) * amp
    rig.rightLeg.rotation.x = -Math.sin(phase) * amp
    rig.leftArm.rotation.x = -Math.sin(phase) * (amp * 0.85)
    rig.rightArm.rotation.x = Math.sin(phase) * (amp * 0.85)
    rig.bodyGroup.position.y = Math.abs(Math.sin(phase)) * (isSprinting ? 0.09 : 0.05)
    rig.torso.rotation.x = isSprinting ? 0.14 : 0.05
    rig.headGroup.rotation.y = Math.sin(phase * 0.5) * 0.06
  } else {
    const breathe = Math.sin(elapsed * 2.4)
    rig.leftLeg.rotation.x *= 0.82
    rig.rightLeg.rotation.x *= 0.82
    rig.leftArm.rotation.x = breathe * 0.05
    rig.rightArm.rotation.x = -breathe * 0.05
    rig.bodyGroup.position.y = breathe * 0.015
    rig.torso.rotation.x = 0
    rig.headGroup.rotation.y = Math.sin(elapsed * 0.8) * 0.12
  }
}

/** Procedural state-driven animation for AI Developer Agents (zero per-frame allocations!) */
export function animateAgentRig(
  rig: CharacterRig,
  status: AgentStatus,
  elapsed: number,
  seed: number,
  isSeated: boolean
) {
  const t = elapsed + seed * 1.7

  rig.thinkingDots.forEach((d) => (d.visible = status === 'thinking'))
  rig.completedRing.visible = status === 'completed'
  rig.errorBeacon.visible = status === 'error'
  rig.offlineZ.visible = status === 'offline'

  if (status === 'offline') {
    rig.shirtMaterial.color.copy(rig.baseShirtColor).lerp(OFFLINE_TINT, 0.72)
  } else {
    rig.shirtMaterial.color.copy(rig.baseShirtColor)
  }

  rig.bodyGroup.rotation.z = 0
  rig.bodyGroup.position.x = 0
  rig.headGroup.rotation.x = 0
  rig.headGroup.rotation.z = 0
  rig.torso.rotation.x = 0

  if (isSeated) {
    rig.bodyGroup.position.y = -0.22
    rig.leftLeg.rotation.x = -1.35
    rig.rightLeg.rotation.x = -1.35
  } else {
    rig.bodyGroup.position.y = 0
    rig.leftLeg.rotation.x = 0
    rig.rightLeg.rotation.x = 0
  }

  switch (status) {
    case 'working': {
      rig.leftArm.rotation.x = -1.08 + Math.sin(t * 14) * 0.14
      rig.rightArm.rotation.x = -1.08 + Math.cos(t * 15.5) * 0.14
      rig.leftArm.rotation.z = -0.14
      rig.rightArm.rotation.z = 0.14
      rig.headGroup.rotation.y = Math.sin(t * 1.4) * 0.24
      rig.headGroup.rotation.x = 0.08 + Math.sin(t * 4) * 0.03
      rig.bodyGroup.position.y = (isSeated ? -0.22 : 0) + Math.sin(t * 5) * 0.014
      break
    }
    case 'thinking': {
      rig.rightArm.rotation.x = -1.65
      rig.rightArm.rotation.z = -0.25
      rig.leftArm.rotation.x = -0.3
      rig.leftArm.rotation.z = 0.1
      rig.headGroup.rotation.z = Math.sin(t * 1.6) * 0.12
      rig.headGroup.rotation.y = Math.sin(t * 0.9) * 0.22
      rig.thinkingDots.forEach((dot, i) => {
        dot.position.y = Math.sin(t * 4.5 + i * 0.9) * 0.07
      })
      break
    }
    case 'waiting': {
      const b = Math.sin(t * 2.2)
      rig.leftArm.rotation.x = isSeated ? -0.45 : b * 0.06
      rig.rightArm.rotation.x = isSeated ? -0.45 : -b * 0.06
      rig.leftArm.rotation.z = 0
      rig.rightArm.rotation.z = 0
      rig.headGroup.rotation.y = Math.sin(t * 0.75) * 0.35
      rig.bodyGroup.position.y = (isSeated ? -0.22 : 0) + b * 0.012
      break
    }
    case 'completed': {
      const hop = Math.abs(Math.sin(t * 4.5))
      rig.bodyGroup.position.y = (isSeated ? -0.18 : 0) + hop * 0.14
      rig.leftArm.rotation.x = -2.4 + Math.sin(t * 9) * 0.2
      rig.rightArm.rotation.x = -2.4 - Math.sin(t * 9) * 0.2
      rig.leftArm.rotation.z = 0.25
      rig.rightArm.rotation.z = -0.25
      rig.completedRing.rotation.z = t * 2.4
      rig.completedRing.position.y = Math.sin(t * 3) * 0.06
      break
    }
    case 'error': {
      rig.bodyGroup.position.x = Math.sin(t * 26) * 0.03
      rig.leftArm.rotation.x = -1.9
      rig.rightArm.rotation.x = -1.9
      rig.leftArm.rotation.z = 0.3
      rig.rightArm.rotation.z = -0.3
      rig.errorBeacon.rotation.y = t * 3.5
      const s = 0.9 + Math.sin(t * 8) * 0.2
      rig.errorBeacon.scale.setScalar(s)
      break
    }
    case 'offline': {
      rig.headGroup.rotation.x = 0.38 + Math.sin(t * 1.2) * 0.06
      rig.leftArm.rotation.x = -0.2
      rig.rightArm.rotation.x = -0.2
      rig.leftArm.rotation.z = 0
      rig.rightArm.rotation.z = 0
      rig.offlineZ.position.y = (t * 0.25) % 0.45
      break
    }
  }
}

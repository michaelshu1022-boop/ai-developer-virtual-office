/**
 * Zero-dependency Web Audio synthesizer for gentle stylized 3D office SFX.
 * Auto-unlocks on the first user gesture and fails silently if audio is unavailable.
 */
class SoundEngine {
  private ctx: AudioContext | null = null
  private enabled = true
  private lastFootstepMs = 0

  constructor() {
    try {
      const saved = localStorage.getItem('office_sfx_enabled')
      if (saved === '0') this.enabled = false
    } catch {
      // ignore storage errors
    }
  }

  public isEnabled(): boolean {
    return this.enabled
  }

  public setEnabled(val: boolean) {
    this.enabled = val
    try {
      localStorage.setItem('office_sfx_enabled', val ? '1' : '0')
    } catch {
      // ignore
    }
    if (val) {
      this.unlock()
      this.playInteract()
    }
  }

  public unlock() {
    if (!this.enabled) return
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        if (!AudioCtx) return
        this.ctx = new AudioCtx()
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume()
      }
    } catch {
      // gracefully silent if browser blocks Web Audio
    }
  }

  private getReadyContext(): AudioContext | null {
    if (!this.enabled) return null
    if (!this.ctx) {
      this.unlock()
    }
    if (!this.ctx || this.ctx.state !== 'running') return null
    return this.ctx
  }

  private tone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType,
    volume: number,
    delaySec = 0
  ) {
    const ctx = this.getReadyContext()
    if (!ctx) return
    const now = ctx.currentTime + delaySec
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freqStart, now)
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + durationSec)
    }
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.linearRampToValueAtTime(volume, now + Math.min(0.015, durationSec * 0.25))
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec)

    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + durationSec + 0.02)
  }

  /** Soft wooden floor footstep tap */
  public playFootstep(isSprinting: boolean) {
    const now = performance.now()
    const interval = isSprinting ? 235 : 340
    if (now - this.lastFootstepMs < interval) return
    this.lastFootstepMs = now
    const pitch = 145 + Math.random() * 35
    this.tone(pitch, pitch * 0.55, 0.055, 'triangle', isSprinting ? 0.045 : 0.032)
  }

  /** Subtle upward jump pop */
  public playJump() {
    this.tone(240, 460, 0.13, 'sine', 0.065)
  }

  /** Crisp two-note interact chime */
  public playInteract() {
    this.tone(587.33, 587.33, 0.09, 'sine', 0.055, 0)
    this.tone(880, 880, 0.13, 'sine', 0.055, 0.055)
  }

  /** Soft airy teleport whoosh */
  public playTeleport() {
    this.tone(280, 740, 0.18, 'sine', 0.05, 0)
    this.tone(520, 1040, 0.16, 'triangle', 0.035, 0.05)
  }

  /** Subtle rising tech pulse on task dispatch */
  public playTaskDispatched() {
    this.tone(440, 554.37, 0.1, 'triangle', 0.055, 0)
    this.tone(659.25, 659.25, 0.14, 'sine', 0.055, 0.08)
  }

  /** Warm major chord on task completion (C5 - E5 - G5) */
  public playTaskCompleted() {
    this.tone(523.25, 523.25, 0.24, 'sine', 0.055, 0)
    this.tone(659.25, 659.25, 0.26, 'sine', 0.05, 0.07)
    this.tone(783.99, 783.99, 0.34, 'sine', 0.055, 0.14)
  }

  /** Gentle double alert tone on task error/failure */
  public playTaskFailed() {
    this.tone(330, 260, 0.15, 'triangle', 0.06, 0)
    this.tone(260, 210, 0.2, 'triangle', 0.06, 0.14)
  }
}

export const soundEngine = new SoundEngine()

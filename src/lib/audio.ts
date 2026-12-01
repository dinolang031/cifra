export type SoundEffect =
  | 'key'
  | 'mechanical'
  | 'scanner'
  | 'receipt'
  | 'reward'
  | 'exact'
  | 'countdown'
  | 'timeout'
  | 'completion'
  | 'perfect'
  | 'doorbell'

export const SOUND_PREFERENCE_KEY = 'cifra-sound-enabled-v1'

const SOUND_EVENTS_KEY = 'cifra-sound-events-v1'
const fallbackPlayedEvents = new Set<string>()
const pendingSounds: SoundEffect[] = []
const activeSources = new Set<AudioScheduledSourceNode>()
let enabled = readSoundPreference()
let hasUserActivation = false
let context: AudioContext | null = null
let queueTimer: number | null = null

const soundDurations: Record<SoundEffect, number> = {
  key: 55,
  mechanical: 75,
  scanner: 170,
  receipt: 320,
  reward: 240,
  exact: 420,
  countdown: 65,
  timeout: 260,
  completion: 430,
  perfect: 700,
  doorbell: 340,
}

export function readSoundPreference(): boolean {
  try {
    const stored = localStorage.getItem(SOUND_PREFERENCE_KEY)
    return stored === null ? true : stored !== 'false'
  } catch {
    return true
  }
}

export function setSoundPreference(value: boolean): void {
  enabled = value
  try {
    localStorage.setItem(SOUND_PREFERENCE_KEY, String(value))
  } catch {
    // Audio remains usable for this page even if the preference cannot be stored.
  }

  if (!value) {
    pendingSounds.length = 0
    if (queueTimer !== null) window.clearTimeout(queueTimer)
    queueTimer = null
    for (const source of activeSources) {
      try {
        source.stop()
      } catch {
        // A scheduled source may already have stopped.
      }
    }
    activeSources.clear()
  }
}

export function claimSoundEvent(eventId: string): boolean {
  try {
    const stored = localStorage.getItem(SOUND_EVENTS_KEY)
    const events: string[] = stored
      ? JSON.parse(stored).filter((entry: unknown): entry is string => typeof entry === 'string')
      : []
    if (events.includes(eventId)) return false
    localStorage.setItem(SOUND_EVENTS_KEY, JSON.stringify([...events.slice(-127), eventId]))
    return true
  } catch {
    if (fallbackPlayedEvents.has(eventId)) return false
    fallbackPlayedEvents.add(eventId)
    return true
  }
}

function getAudioContext(): AudioContext | null {
  if (context) return context
  if (typeof window === 'undefined' || !('AudioContext' in window)) return null

  try {
    context = new window.AudioContext()
    return context
  } catch {
    return null
  }
}

export function unlockAudio(): void {
  if (!enabled) return
  hasUserActivation = true
  const audioContext = getAudioContext()
  if (audioContext?.state === 'suspended') void audioContext.resume().catch(() => undefined)
}

function tone(audioContext: AudioContext, frequency: number, start: number, duration: number, volume: number, type: OscillatorType = 'sine'): void {
  const oscillator = audioContext.createOscillator()
  const gain = audioContext.createGain()
  oscillator.type = type
  oscillator.frequency.setValueAtTime(frequency, start)
  gain.gain.setValueAtTime(0.0001, start)
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.008)
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)
  oscillator.connect(gain)
  gain.connect(audioContext.destination)
  activeSources.add(oscillator)
  oscillator.addEventListener('ended', () => activeSources.delete(oscillator), { once: true })
  oscillator.start(start)
  oscillator.stop(start + duration)
}

function noise(audioContext: AudioContext, start: number, duration: number, volume: number): void {
  const length = Math.max(1, Math.floor(audioContext.sampleRate * duration))
  const buffer = audioContext.createBuffer(1, length, audioContext.sampleRate)
  const samples = buffer.getChannelData(0)
  for (let index = 0; index < length; index += 1) samples[index] = (Math.random() * 2 - 1) * (1 - index / length)
  const source = audioContext.createBufferSource()
  const filter = audioContext.createBiquadFilter()
  const gain = audioContext.createGain()
  source.buffer = buffer
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(1600, start)
  gain.gain.setValueAtTime(volume, start)
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)
  source.connect(filter)
  filter.connect(gain)
  gain.connect(audioContext.destination)
  activeSources.add(source)
  source.addEventListener('ended', () => activeSources.delete(source), { once: true })
  source.start(start)
}

function renderSound(effect: SoundEffect): void {
  const audioContext = getAudioContext()
  if (!audioContext || audioContext.state !== 'running') return
  const now = audioContext.currentTime + 0.012

  switch (effect) {
    case 'key':
      tone(audioContext, 540, now, 0.035, 0.045, 'triangle')
      break
    case 'mechanical':
      tone(audioContext, 300, now, 0.045, 0.035, 'triangle')
      break
    case 'scanner':
      tone(audioContext, 1250, now, 0.06, 0.07)
      tone(audioContext, 1760, now + 0.065, 0.065, 0.055)
      break
    case 'receipt':
      noise(audioContext, now, 0.26, 0.028)
      tone(audioContext, 170, now + 0.25, 0.045, 0.022, 'triangle')
      break
    case 'reward':
      tone(audioContext, 880, now, 0.11, 0.045)
      tone(audioContext, 1175, now + 0.075, 0.13, 0.04)
      break
    case 'exact':
      tone(audioContext, 660, now, 0.14, 0.05)
      tone(audioContext, 880, now + 0.11, 0.15, 0.05)
      tone(audioContext, 1320, now + 0.23, 0.17, 0.045)
      break
    case 'countdown':
      tone(audioContext, 740, now, 0.045, 0.025, 'triangle')
      break
    case 'timeout':
      tone(audioContext, 523, now, 0.12, 0.04)
      tone(audioContext, 392, now + 0.13, 0.13, 0.035)
      break
    case 'completion':
      tone(audioContext, 659, now, 0.12, 0.045)
      tone(audioContext, 784, now + 0.11, 0.14, 0.045)
      tone(audioContext, 988, now + 0.24, 0.18, 0.04)
      break
    case 'perfect':
      tone(audioContext, 523, now, 0.17, 0.045)
      tone(audioContext, 659, now + 0.12, 0.17, 0.045)
      tone(audioContext, 784, now + 0.24, 0.17, 0.045)
      tone(audioContext, 1047, now + 0.36, 0.3, 0.05)
      break
    case 'doorbell':
      tone(audioContext, 784, now, 0.15, 0.035)
      tone(audioContext, 988, now + 0.12, 0.2, 0.035)
      break
  }
}

function playNext(): void {
  if (!enabled || pendingSounds.length === 0) {
    queueTimer = null
    return
  }
  const effect = pendingSounds.shift()
  if (!effect) return
  renderSound(effect)
  queueTimer = window.setTimeout(playNext, soundDurations[effect])
}

export function playSound(effect: SoundEffect): void {
  if (!enabled || !hasUserActivation || typeof window === 'undefined') return
  const audioContext = getAudioContext()
  if (!audioContext) return
  if (audioContext.state === 'suspended') {
    void audioContext.resume().then(() => {
      if (queueTimer === null) playNext()
    }).catch(() => undefined)
  }
  if (effect === 'key' || effect === 'mechanical') {
    if (pendingSounds.length >= 2) return
  } else {
    for (let index = pendingSounds.length - 1; index >= 0; index -= 1) {
      if (pendingSounds[index] === 'key' || pendingSounds[index] === 'mechanical') pendingSounds.splice(index, 1)
    }
    if (pendingSounds.length >= 4) return
  }
  pendingSounds.push(effect)
  if (queueTimer === null && audioContext.state === 'running') playNext()
}

export function playSoundEvent(eventId: string, effect: SoundEffect): void {
  if (claimSoundEvent(eventId)) playSound(effect)
}

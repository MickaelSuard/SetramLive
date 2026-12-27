let audio: AudioContext | undefined

/** Browsers only let a page make sounds after a touch: to be called from one. */
export function allowRing() {
  try { audio ??= new AudioContext(); audio.resume().catch(() => undefined) } catch { /* No sound: the screen still tells. */ }
}

/** Three rising notes, and a vibration where the phone has one. Tells whether the page may make sounds. */
export function ring() {
  navigator.vibrate?.([300, 120, 300, 120, 600])
  if (!audio) return false
  // An iPhone set to silent mutes a page, unless it plays the way music does.
  const session = (navigator as { audioSession?: { type: string } }).audioSession
  if (session) { session.type = 'playback'; window.setTimeout(() => { session.type = 'auto' }, 2_000) }
  audio.resume().catch(() => undefined)
  for (const [k, pitch] of [660, 880, 1_100].entries()) {
    const at = audio.currentTime + k * .28, tone = audio.createOscillator(), volume = audio.createGain()
    tone.frequency.value = pitch
    volume.gain.setValueAtTime(0, at)
    volume.gain.linearRampToValueAtTime(.5, at + .02)
    volume.gain.exponentialRampToValueAtTime(.001, at + .26)
    tone.connect(volume).connect(audio.destination)
    tone.start(at)
    tone.stop(at + .27)
  }
  return true
}

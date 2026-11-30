export const BGM_VOLUME = 0.35
export const BGM_FADE_IN_MS = 800
export const BGM_FADE_OUT_MS = 400

export interface BgmTrack {
  play(): Promise<void>
  fadeTo(volume: number, ms: number): void
  pause(): void
  dispose(): void
}

/** Prefer Web Audio for reliable volume control (including iOS). Request
 * cross-origin audio anonymously and fall back to ordinary media playback if
 * the host does not permit CORS. Never route non-CORS audio into a silent graph.
 */
export function createAudioTrack(url: string, loop = true): BgmTrack {
  let audio: HTMLAudioElement
  let context: AudioContext | undefined
  let gain: GainNode | undefined
  function release() {
    audio?.pause()
    audio?.removeAttribute('src')
    audio?.load()
    void context?.close().catch(() => {})
    context = undefined
    gain = undefined
  }
  function fallback() {
    audio = new Audio(url)
    audio.loop = loop
    audio.volume = 0
  }
  if (typeof AudioContext === 'function') {
    try {
      audio = new Audio()
      audio.loop = loop
      audio.crossOrigin = 'anonymous'
      context = new AudioContext()
      gain = context.createGain()
      gain.gain.value = 0
      context.createMediaElementSource(audio).connect(gain).connect(context.destination)
      audio.src = url
    } catch {
      release()
      fallback()
    }
  } else fallback()
  let timer: ReturnType<typeof setInterval> | undefined
  let from = 0, to = 0, started = 0, duration = 0
  const level = () => duration ? from + (to - from) * Math.min(1, (performance.now() - started) / duration) : to
  const fadeTo = (volume: number, ms: number) => {
    clearInterval(timer)
    from = level()
    to = volume
    duration = ms
    started = performance.now()
    if (gain && context) {
      const now = context.currentTime
      gain.gain.cancelScheduledValues(now)
      gain.gain.setValueAtTime(ms ? from : to, now)
      if (ms) gain.gain.linearRampToValueAtTime(to, now + ms / 1000)
    } else {
      audio.volume = ms ? from : to
      if (ms) timer = setInterval(() => {
        audio.volume = level()
        if (performance.now() - started >= ms) clearInterval(timer)
      }, 20)
    }
  }
  let revision = 0
  const pause = () => { revision++; fadeTo(0, 0); audio.pause() }
  return {
    async play() {
      const attempt = ++revision
      try {
        const resume = context && context.state !== 'running' ? context.resume() : undefined
        await Promise.all([audio.play(), resume])
      } catch (error) {
        // A CORS failure is a media load error; never retry a denied autoplay
        // or an intentionally interrupted start using a different element.
        const name = error instanceof Error || error instanceof DOMException ? error.name : ''
        if (attempt !== revision || !gain || !['NotSupportedError', 'NetworkError'].includes(name)) throw error
        release()
        fallback()
        await audio.play()
      }
    },
    fadeTo,
    pause,
    dispose() {
      revision++
      fadeTo(0, 0)
      release()
    },
  }
}

type Playing = { track: BgmTrack; started: boolean; attempt: number }

/** A single detail soundtrack, with at most one outgoing track during a crossfade. */
export function createBgmController(onPlaying: () => void, makeTrack: (url: string) => BgmTrack = createAudioTrack) {
  let source: string | undefined
  let enabled = true
  let current: Playing | undefined
  let outgoing: BgmTrack | undefined
  let stopTimer: ReturnType<typeof setTimeout> | undefined

  function stopOutgoing() {
    clearTimeout(stopTimer)
    outgoing?.dispose()
    outgoing = undefined
  }
  function retire() {
    stopOutgoing()
    const old = current
    current = undefined
    if (!old) return
    old.attempt++
    if (!old.started || document.hidden) { old.track.dispose(); return }
    outgoing = old.track
    outgoing.fadeTo(0, BGM_FADE_OUT_MS)
    stopTimer = setTimeout(stopOutgoing, BGM_FADE_OUT_MS)
  }
  function start(entry: Playing) {
    const attempt = ++entry.attempt
    void (async () => {
      try {
        await entry.track.play()
        if (entry !== current || attempt !== entry.attempt || document.hidden) return
        entry.started = true
        entry.track.fadeTo(BGM_VOLUME, BGM_FADE_IN_MS)
        onPlaying()
      } catch {
        // Autoplay policy, unavailable URLs and interruption are nonfatal.
        if (entry === current && attempt === entry.attempt) {
          current = undefined
          entry.track.dispose()
        }
      }
    })()
  }
  function open() {
    if (!source || !enabled || document.hidden) return
    try {
      current = { track: makeTrack(source), started: false, attempt: 0 }
      start(current)
    } catch { /* Audio is optional. */ }
  }
  function visibilityChanged() {
    if (document.hidden) {
      stopOutgoing()
      if (current) {
        current.attempt++
        current.started = false
        current.track.pause()
      }
    } else if (current) start(current)
    else open()
  }
  document.addEventListener('visibilitychange', visibilityChanged)
  return {
    set(url: string | undefined, soundEnabled: boolean) {
      if (url === source && enabled === soundEnabled) return
      source = url
      enabled = soundEnabled
      retire()
      open()
    },
    dispose() {
      document.removeEventListener('visibilitychange', visibilityChanged)
      stopOutgoing()
      current?.track.dispose()
      current = undefined
    },
  }
}

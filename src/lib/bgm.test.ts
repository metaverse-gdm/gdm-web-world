import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { BGM_FADE_IN_MS, BGM_FADE_OUT_MS, BGM_VOLUME, createAudioTrack, createBgmController } from './bgm'

const song = 'https://example.com/song.mp3'
const song2 = 'https://example.com/song2.ogg'
const track = () => ({ play: vi.fn(async () => {}), pause: vi.fn(), fadeTo: vi.fn(), dispose: vi.fn() })
let hidden = false
let dispose: (() => void) | undefined
beforeEach(() => {
  vi.useFakeTimers()
  hidden = false
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
})
afterEach(() => { dispose?.(); dispose = undefined; vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

function setup() {
  const tracks: ReturnType<typeof track>[] = []
  const makeTrack = vi.fn(() => { const next = track(); tracks.push(next); return next })
  const onPlaying = vi.fn()
  const controller = createBgmController(onPlaying, makeTrack)
  dispose = controller.dispose
  return { controller, makeTrack, tracks, onPlaying }
}

it('opens, fades in, crossfades on switching, and fades out then stops on close', async () => {
  const { controller, tracks, makeTrack, onPlaying } = setup()
  controller.set(song, true)
  await Promise.resolve()
  expect(makeTrack).toHaveBeenCalledWith(song)
  expect(tracks[0].play).toHaveBeenCalledOnce()
  expect(tracks[0].fadeTo).toHaveBeenCalledWith(BGM_VOLUME, BGM_FADE_IN_MS)
  expect(onPlaying).toHaveBeenCalledOnce()
  controller.set(song2, true)
  await Promise.resolve()
  expect(tracks[0].fadeTo).toHaveBeenLastCalledWith(0, BGM_FADE_OUT_MS)
  expect(tracks[1].fadeTo).toHaveBeenCalledWith(BGM_VOLUME, BGM_FADE_IN_MS)
  vi.advanceTimersByTime(BGM_FADE_OUT_MS - 1)
  expect(tracks[0].dispose).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(tracks[0].dispose).toHaveBeenCalledOnce()
  controller.set(undefined, true)
  expect(tracks[1].fadeTo).toHaveBeenLastCalledWith(0, BGM_FADE_OUT_MS)
  vi.advanceTimersByTime(BGM_FADE_OUT_MS)
  expect(tracks[1].dispose).toHaveBeenCalledOnce()
})

it('honors sound off on entry and fades on toggle, including rapid changes', async () => {
  const { controller, tracks, makeTrack } = setup()
  controller.set(song, false)
  expect(makeTrack).not.toHaveBeenCalled()
  controller.set(song, true)
  await Promise.resolve()
  controller.set(song, false)
  expect(tracks[0].fadeTo).toHaveBeenLastCalledWith(0, BGM_FADE_OUT_MS)
  controller.set(song, true)
  await Promise.resolve()
  expect(tracks[0].dispose).toHaveBeenCalledOnce()
  controller.set(song, true)
  expect(makeTrack).toHaveBeenCalledTimes(2)
  expect(tracks[1].fadeTo).toHaveBeenCalledWith(BGM_VOLUME, BGM_FADE_IN_MS)
})

it('handles autoplay rejection without a playing notification or unhandled rejection', async () => {
  const denied = track()
  denied.play.mockRejectedValue(new DOMException('Autoplay blocked', 'NotAllowedError'))
  const onPlaying = vi.fn()
  const controller = createBgmController(onPlaying, () => denied)
  dispose = controller.dispose
  controller.set(song, true)
  await vi.advanceTimersByTimeAsync(0)
  expect(denied.dispose).toHaveBeenCalledOnce()
  expect(denied.fadeTo).not.toHaveBeenCalled()
  expect(onPlaying).not.toHaveBeenCalled()
})

it('pauses immediately while hidden, resumes with a fade, and does not play a hidden route', async () => {
  const { controller, tracks, makeTrack } = setup()
  const visibility = (value: boolean) => { hidden = value; document.dispatchEvent(new Event('visibilitychange')) }
  visibility(true)
  controller.set(song, true)
  expect(makeTrack).not.toHaveBeenCalled()
  visibility(false)
  await Promise.resolve()
  visibility(true)
  expect(tracks[0].pause).toHaveBeenCalledOnce()
  visibility(false)
  await Promise.resolve()
  expect(tracks[0].play).toHaveBeenCalledTimes(2)
  expect(tracks[0].fadeTo).toHaveBeenCalledTimes(2)
  visibility(true)
  controller.set(undefined, true)
  visibility(false)
  expect(tracks[0].dispose).toHaveBeenCalledOnce()
  expect(makeTrack).toHaveBeenCalledOnce()
})

it('disposes an in-flight start on close and ignores late playback completion', async () => {
  const waiting = track()
  let complete!: () => void
  waiting.play.mockReturnValue(new Promise(resolve => { complete = resolve }))
  const onPlaying = vi.fn()
  const controller = createBgmController(onPlaying, () => waiting)
  dispose = controller.dispose
  controller.set(song, true)
  controller.set(undefined, true)
  complete()
  await Promise.resolve()
  expect(waiting.dispose).toHaveBeenCalledOnce()
  expect(onPlaying).not.toHaveBeenCalled()
})

it('sets loop and ramps actual fallback audio volume down and up', async () => {
  vi.stubGlobal('AudioContext', undefined)
  const audio = { volume: 1, loop: false, play: vi.fn(async () => {}), pause: vi.fn(), removeAttribute: vi.fn(), load: vi.fn() }
  vi.stubGlobal('Audio', function () { return audio })
  const entry = createAudioTrack(song)
  dispose = entry.dispose
  expect(audio.loop).toBe(true)
  expect(audio.volume).toBe(0)
  await entry.play()
  entry.fadeTo(BGM_VOLUME, BGM_FADE_IN_MS)
  vi.advanceTimersByTime(400)
  expect(audio.volume).toBeCloseTo(BGM_VOLUME / 2)
  vi.advanceTimersByTime(400)
  expect(audio.volume).toBeCloseTo(BGM_VOLUME)
  entry.fadeTo(0, BGM_FADE_OUT_MS)
  vi.advanceTimersByTime(400)
  expect(audio.volume).toBe(0)
})

it('uses a GainNode ramp for CORS-enabled media and closes its graph after disposal', async () => {
  const audio = { volume: 1, loop: false, src: '', crossOrigin: '', play: vi.fn(async () => {}), pause: vi.fn(), removeAttribute: vi.fn(), load: vi.fn() }
  const param = { value: 1, cancelScheduledValues: vi.fn(), setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }
  const gain = { gain: param, connect: vi.fn() }
  const context = { state: 'running', currentTime: 2, destination: {}, createGain: () => gain,
    createMediaElementSource: () => ({ connect: () => gain }), close: vi.fn(async () => {}) }
  vi.stubGlobal('Audio', function () { return audio })
  vi.stubGlobal('AudioContext', function () { return context })
  const entry = createAudioTrack(song)
  dispose = entry.dispose
  expect(audio.crossOrigin).toBe('anonymous')
  expect(audio.src).toBe(song)
  expect(param.value).toBe(0)
  await entry.play()
  entry.fadeTo(BGM_VOLUME, BGM_FADE_IN_MS)
  expect(param.linearRampToValueAtTime).toHaveBeenCalledWith(BGM_VOLUME, 2.8)
  entry.fadeTo(0, BGM_FADE_OUT_MS)
  expect(param.linearRampToValueAtTime).toHaveBeenCalledWith(0, 2.4)
  entry.dispose()
  dispose = undefined
  expect(context.close).toHaveBeenCalledOnce()
})

it('falls back to native media on a CORS load error', async () => {
  const makeAudio = () => ({ volume: 1, loop: false, src: '', crossOrigin: '', play: vi.fn(async () => {}), pause: vi.fn(), removeAttribute: vi.fn(), load: vi.fn() })
  const cors = makeAudio(), direct = makeAudio()
  const gain = { gain: { value: 1, cancelScheduledValues: vi.fn(), setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }, connect: vi.fn() }
  const context = { state: 'running', currentTime: 0, destination: {}, createGain: () => gain,
    createMediaElementSource: () => ({ connect: () => gain }), close: vi.fn(async () => {}) }
  cors.play.mockRejectedValue(new DOMException('Media could not load', 'NotSupportedError'))
  const audios = [cors, direct]
  vi.stubGlobal('Audio', function () { return audios.shift() })
  vi.stubGlobal('AudioContext', function () { return context })
  const entry = createAudioTrack(song)
  dispose = entry.dispose
  await entry.play()
  expect(cors.pause).toHaveBeenCalledOnce()
  expect(direct.play).toHaveBeenCalledOnce()
  expect(direct.volume).toBe(0)
  expect(context.close).toHaveBeenCalledOnce()
})

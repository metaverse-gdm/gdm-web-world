import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FlowItem } from './FlowingReviews'
import { FlowingReviews, MESSAGE_FADE_MS } from './FlowingReviews'

const records: FlowItem[] = ['First', 'Second', 'Third'].map(text => ({ key: text, text, kind: 'message' }))
let host: HTMLDivElement
let reduced: boolean
let media: MediaQueryList
let launches: { element: HTMLElement; lane: string; time: number; duration: number; animation: Animation; frames: Keyframe[] }[]
const show = (active = true, messages = records, rng = () => 0) => act(() => render(<FlowingReviews active={active} items={messages} rng={rng} />, host))
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
const layer = () => host.querySelector('.review-ticker')
const message = () => layer()?.querySelector('.review-caption')?.textContent

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'))
  reduced = false
  launches = []
  const matchMedia = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation(query => {
    media = matchMedia(query)
    vi.spyOn(media, 'matches', 'get').mockImplementation(() => reduced)
    return media
  })
  vi.useFakeTimers()
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('review-flow-track') ? 300 : 120
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(60)
  vi.spyOn(HTMLElement.prototype, 'animate').mockImplementation(function (this: HTMLElement, frames, options) {
    const duration = Number((options as KeyframeAnimationOptions).duration)
    const time = Date.now()
    let paused: number | undefined
    const timer = setTimeout(() => animation.onfinish?.call(animation, {} as AnimationPlaybackEvent), Math.ceil(duration))
    const animation = {
      get currentTime() { return paused ?? Date.now() - time },
      onfinish: null,
      pause: vi.fn(() => { paused = Date.now() - time; clearTimeout(timer) }),
      cancel: vi.fn(() => clearTimeout(timer)),
    } as unknown as Animation
    launches.push({ element: this, lane: this.dataset.lane!, time, duration, animation, frames: frames as Keyframe[] })
    return animation
  })
})

afterEach(() => {
  act(() => render(null, host))
  host.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('shuffles, waits for the random delay, and flows across two lanes without catching up', () => {
  // First flight is slow, following flights are fast; all gaps and lane choices are minimal.
  const values = [0, 0, 0, 0, 0, 0, 0, .999, 0, 0, .999]
  show(true, records, () => values.shift() ?? 0)
  advance(149)
  expect(layer()).toBeNull()
  advance(1)
  expect(launches).toHaveLength(1)
  const first = launches[0]
  expect(first.element.textContent).toBe('Second')
  expect(first.lane).toBe('0')
  expect(first.frames).toEqual([{ transform: 'translateX(300px)' }, { transform: 'translateX(-120px)' }])
  expect(first.duration).toBeCloseTo(420 / 59.5 * 1000)
  advance(600)
  expect(launches).toHaveLength(2)
  expect(launches[1].lane).toBe('1')
  expect(launches[1].element.textContent).toBe('Third')
  expect(launches[1].duration).toBeCloseTo(420 / (70 * (0.85 + .999 * .3)) * 1000)
  expect(layer()?.querySelectorAll('.review-flow-comment')).toHaveLength(2)
  advance(600)
  expect(launches).toHaveLength(2)
  for (let i = 0; i < 160; i++) advance(100)
  expect(launches.length).toBeGreaterThan(4)
  expect(new Set(launches.slice(0, 3).map(flight => flight.element.textContent))).toEqual(new Set(records.map(record => record.text)))
  for (let i = 1; i < launches.length; i++) {
    const current = launches[i]
    expect(current.element.textContent).not.toBe(launches[i - 1].element.textContent)
    for (const previous of launches.slice(0, i).filter(flight => flight.lane === current.lane)) {
      const elapsed = current.time - previous.time
      if (elapsed >= previous.duration) continue
      // Separation is linear in time; checking entry and the earlier tail's exit
      // proves they stay separated for the entire shared portion of the flight.
      const entryGap = elapsed * 420 / previous.duration - 120
      const exitGap = 300 - (previous.duration - elapsed) * 420 / current.duration
      expect(entryGap).toBeGreaterThanOrEqual(20)
      expect(exitGap).toBeGreaterThanOrEqual(20)
    }
  }
})

it('cancels pending spawns and freezes the layer during exit, then clears all animations', () => {
  show()
  advance(100)
  show(false)
  advance(20000)
  expect(layer()).toBeNull()
  expect(launches).toHaveLength(0)
  show()
  advance(150)
  advance(600)
  expect(launches).toHaveLength(2)
  const last = launches.at(-1)?.element.textContent
  show(false)
  expect(layer()?.getAttribute('data-active')).toBe('false')
  launches.forEach(flight => expect(flight.animation.pause).toHaveBeenCalledOnce())
  advance(MESSAGE_FADE_MS - 1)
  expect(layer()?.querySelectorAll('.review-flow-comment')).toHaveLength(2)
  advance(1)
  expect(layer()).toBeNull()
  launches.forEach(flight => expect(flight.animation.cancel).toHaveBeenCalledOnce())
  advance(20000)
  expect(launches).toHaveLength(2)
  show()
  advance(150)
  expect(launches.at(-1)?.element.textContent).not.toBe(last)
  act(() => render(null, host))
  expect(launches.at(-1)?.animation.cancel).toHaveBeenCalledOnce()
  advance(20000)
  expect(launches).toHaveLength(3)
})

it('uses only the lower lane in a shallow thumbnail band', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(28)
  show()
  advance(150)
  advance(600)
  expect(launches).toHaveLength(1)
  advance(8000)
  expect(launches.length).toBeGreaterThan(1)
  expect(launches.every(flight => flight.lane === '0')).toBe(true)
})

it('rests a lone flowing comment after exiting before spawning it again', () => {
  show(true, [records[0]])
  advance(150)
  advance(Math.ceil(launches[0].duration))
  expect(layer()?.querySelector('.review-flow-comment')).toBeNull()
  advance(5999)
  expect(launches).toHaveLength(1)
  advance(1)
  expect(launches).toHaveLength(2)
  expect(launches[1].element.textContent).toBe('First')
})

it('flows highlights alongside messages and clears in-flight captions when a message joins', () => {
  const highlight: FlowItem = { key: 'highlight:Explore', text: 'Explore the world', kind: 'highlight' }
  show(true, [highlight])
  advance(150)
  expect(launches[0].element.dataset.kind).toBe('highlight')
  expect(launches[0].element.textContent).toBe('Explore the world')
  show(true, [records[0], highlight])
  expect(launches[0].animation.cancel).toHaveBeenCalledOnce()
  expect(host.querySelector('[data-kind="highlight"]')).toBeNull()
  advance(150)
  expect(launches[1].element.dataset.kind).toBe('message')
  expect(launches[1].element.textContent).toBe('First')
  advance(600)
  expect(launches[2].element.dataset.kind).toBe('highlight')
  expect(launches[2].element.textContent).toBe('Explore the world')
  for (let i = 0; i < 160; i++) advance(100)
  expect(launches.length).toBeGreaterThan(4)
  expect(new Set(launches.slice(1).map(flight => flight.element.dataset.kind))).toEqual(new Set(['message', 'highlight']))
})

it('uses one cross-fading caption at a time with reduced motion', () => {
  reduced = true
  show()
  advance(149)
  expect(layer()).toBeNull()
  advance(1)
  expect(message()).toBe('Second')
  const seen = [message()]
  for (let i = 0; i < 3; i++) {
    advance(4199)
    expect(layer()?.getAttribute('data-active')).toBe('true')
    advance(1)
    expect(layer()?.getAttribute('data-active')).toBe('false')
    expect(message()).toBe(seen.at(-1))
    advance(MESSAGE_FADE_MS)
    expect(host.querySelectorAll('.review-caption')).toHaveLength(1)
    expect(message()).not.toBe(seen.at(-1))
    seen.push(message())
  }
  expect(new Set(seen.slice(0, 3))).toEqual(new Set(records.map(record => record.text)))
  expect(launches).toHaveLength(0)
})

it('switches to stationary captions when reduced motion is enabled during a flight', () => {
  show()
  advance(150)
  reduced = true
  act(() => { media.dispatchEvent(new Event('change')) })
  expect(launches[0].animation.cancel).toHaveBeenCalledOnce()
  expect(layer()).toBeNull()
  advance(150)
  expect(message()).toBeTruthy()
  expect(launches).toHaveLength(1)
})

it('rests a lone message offscreen before gently showing it again (reduced motion holds longer)', () => {
  reduced = true
  show(true, [records[0]], () => .5)
  advance(374)
  expect(layer()).toBeNull()
  advance(1)
  expect(message()).toBe('First')
  advance(5099)
  expect(layer()?.getAttribute('data-active')).toBe('true')
  advance(1)
  expect(layer()?.getAttribute('data-active')).toBe('false')
  advance(MESSAGE_FADE_MS)
  expect(layer()).toBeNull()
  advance(7999)
  expect(layer()).toBeNull()
  advance(1)
  expect(message()).toBe('First')
  expect(layer()?.getAttribute('data-active')).toBe('true')
})

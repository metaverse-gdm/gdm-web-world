import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CENTER_IDLE_MS, observeCenteredCards, selectCenteredCard } from './centeredCards'

it('chooses the nearest thumbnail center only among sufficiently visible cards', () => {
  const candidates = [
    { value: 'top', top: -80, bottom: 240, visible: .75 },
    { value: 'central but clipped', top: 200, bottom: 600, visible: .59 },
    { value: 'closest eligible', top: 240, bottom: 520, visible: .6 },
    { value: 'bottom', top: 600, bottom: 850, visible: .8 },
  ]
  expect(selectCenteredCard(candidates, 800)).toBe('closest eligible')
  expect(selectCenteredCard(candidates.filter(card => card.visible < .6), 800)).toBeUndefined()
  expect(selectCenteredCard([{ value: 'empty', top: 400, bottom: 400, visible: 1 }], 800)).toBeUndefined()
  expect(selectCenteredCard([{ value: 'first', top: 100, bottom: 500, visible: 1 },
    { value: 'second', top: 300, bottom: 700, visible: 1 }], 800)).toBe('first')
})

let update: IntersectionObserverCallback
let host: HTMLDivElement
const subscriptions: ReturnType<typeof observeCenteredCards>[] = []
const subscribe = (onSelection: (target?: HTMLElement) => void) => {
  const subscription = observeCenteredCards(onSelection)
  subscriptions.push(subscription)
  return subscription
}

beforeEach(() => {
  vi.useFakeTimers()
  host = document.body.appendChild(document.createElement('div'))
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { update = callback }
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() { return [] }
  })
})

afterEach(() => {
  for (const subscription of subscriptions.splice(0)) subscription.dispose()
  host.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('shares selection across grids, clears on scroll, measures only at idle, and pauses for dialogs', async () => {
  const height = window.innerHeight
  const first = host.appendChild(document.createElement('div'))
  const second = host.appendChild(document.createElement('div'))
  const firstRect = vi.spyOn(first, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, height / 2 - 50, 100, 100))
  const secondRect = vi.spyOn(second, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, height / 2 + 100, 100, 100))
  const onFirst = vi.fn()
  const onSecond = vi.fn()
  subscribe(onFirst).setTargets([first])
  subscribe(onSecond).setTargets([second])
  update([first, second].map(target => ({ target, isIntersecting: true, intersectionRatio: 1,
    boundingClientRect: new DOMRect(), intersectionRect: new DOMRect(), rootBounds: null, time: 0 })), {} as IntersectionObserver)
  vi.advanceTimersByTime(CENTER_IDLE_MS - 1)
  expect(firstRect).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(onFirst).toHaveBeenLastCalledWith(first)
  expect(onSecond).not.toHaveBeenCalled()
  firstRect.mockClear().mockReturnValue(new DOMRect(0, height / 2 - 200, 100, 100))
  secondRect.mockReturnValue(new DOMRect(0, height / 2 - 50, 100, 100))
  window.dispatchEvent(new Event('scroll'))
  expect(onFirst).toHaveBeenLastCalledWith()
  vi.advanceTimersByTime(300)
  window.dispatchEvent(new Event('scroll'))
  vi.advanceTimersByTime(CENTER_IDLE_MS - 1)
  expect(firstRect).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(onSecond).toHaveBeenLastCalledWith(second)

  const dialog = host.appendChild(document.createElement('dialog'))
  dialog.setAttribute('open', '')
  await Promise.resolve()
  expect(onSecond).toHaveBeenLastCalledWith()
  window.dispatchEvent(new Event('scroll'))
  vi.advanceTimersByTime(CENTER_IDLE_MS * 2)
  expect(onSecond).toHaveBeenLastCalledWith()
  dialog.remove()
  await Promise.resolve()
  vi.advanceTimersByTime(CENTER_IDLE_MS)
  expect(onSecond).toHaveBeenLastCalledWith(second)
})

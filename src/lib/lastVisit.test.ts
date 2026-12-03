import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getPreviousVisit, initLastVisit, isNewSinceVisit } from './lastVisit'

const key = 'gdm-world:last-visit:v1'
let stop: (() => void) | undefined
beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
  vi.setSystemTime(100_000)
})
afterEach(() => {
  stop?.()
  stop = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('snapshots the previous visit on start and keeps it stable while saving periodically', () => {
  stop = initLastVisit()
  expect(getPreviousVisit()).toBeUndefined()
  expect(localStorage.getItem(key)).toBe('100000')
  stop()
  vi.setSystemTime(200_000)
  stop = initLastVisit()
  expect(getPreviousVisit()).toBe(100_000)
  expect(initLastVisit()).toBe(stop)
  vi.advanceTimersByTime(60_000)
  expect(localStorage.getItem(key)).toBe('260000')
  expect(getPreviousVisit()).toBe(100_000)
  stop()
  vi.setSystemTime(300_000)
  stop = initLastVisit()
  expect(getPreviousVisit()).toBe(260_000)
})

it('checkpoints at hide and pagehide without advancing while hidden', () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  localStorage.setItem(key, '50000')
  stop = initLastVisit()
  vi.advanceTimersByTime(15_000)
  document.dispatchEvent(new Event('visibilitychange'))
  expect(localStorage.getItem(key)).toBe('100000')
  hidden.mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  expect(localStorage.getItem(key)).toBe('115000')
  vi.advanceTimersByTime(60_000)
  expect(localStorage.getItem(key)).toBe('115000')
  window.dispatchEvent(new Event('pagehide'))
  expect(localStorage.getItem(key)).toBe('175000')
  expect(getPreviousVisit()).toBe(50_000)
})

it.each(['', 'nope', '-2', '100001', '1.5'])('ignores invalid stored timestamp %s', value => {
  localStorage.setItem(key, value)
  stop = initLastVisit()
  expect(getPreviousVisit()).toBeUndefined()
})

it('works without available storage', () => {
  const fail = () => { throw new Error('Storage unavailable') }
  vi.stubGlobal('localStorage', { getItem: fail, setItem: fail })
  stop = initLastVisit()
  expect(getPreviousVisit()).toBeUndefined()
  expect(() => vi.advanceTimersByTime(60_000)).not.toThrow()
})

it('marks only valid creation times strictly after a known previous visit', () => {
  expect(isNewSinceVisit(51, 50)).toBe(true)
  expect(isNewSinceVisit(50, 50)).toBe(false)
  expect(isNewSinceVisit(49, 50)).toBe(false)
  expect(isNewSinceVisit(51, undefined)).toBe(false)
  expect(isNewSinceVisit(NaN, 50)).toBe(false)
  expect(isNewSinceVisit(Infinity, 50)).toBe(false)
})

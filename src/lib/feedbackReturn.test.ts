import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PROJECT_ID } from '../test/fixtures'
import { clearFeedbackReturn, feedbackReturn, rememberFeedbackReturn, subscribeFeedbackReturn } from './feedbackReturn'

const KEY = 'gdm-world:feedback-return:v1'
beforeEach(() => clearFeedbackReturn())
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear() })

it('keeps only the latest work and forgets it once cleared', () => {
  const other = crypto.randomUUID()
  rememberFeedbackReturn(other)
  rememberFeedbackReturn(PROJECT_ID)
  expect(localStorage.getItem(KEY)).toBe(PROJECT_ID)
  expect(feedbackReturn()).toBe(PROJECT_ID)
  clearFeedbackReturn()
  expect(feedbackReturn()).toBeUndefined()
  expect(localStorage.getItem(KEY)).toBeNull()
})

it('ignores stored values that are not a work', () => {
  localStorage.setItem(KEY, '../admin')
  expect(feedbackReturn()).toBeUndefined()
})

it('works for the visit when storage is unavailable', () => {
  const unavailable = () => { throw new Error('unavailable') }
  vi.stubGlobal('localStorage', { getItem: unavailable, setItem: unavailable, removeItem: unavailable, clear() {} })
  rememberFeedbackReturn(PROJECT_ID)
  expect(feedbackReturn()).toBe(PROJECT_ID)
  clearFeedbackReturn()
  expect(feedbackReturn()).toBeUndefined()
})

it('reports changes made here and in other tabs', () => {
  const changed = vi.fn()
  const off = subscribeFeedbackReturn(changed)
  rememberFeedbackReturn(PROJECT_ID)
  window.dispatchEvent(new StorageEvent('storage', { key: KEY }))
  window.dispatchEvent(new StorageEvent('storage', { key: 'other' }))
  expect(changed).toHaveBeenCalledTimes(2)
  off()
  clearFeedbackReturn()
  expect(changed).toHaveBeenCalledTimes(2)
})

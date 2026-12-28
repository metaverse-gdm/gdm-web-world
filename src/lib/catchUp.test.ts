import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CATCH_UP_WAIT_MS, createCatchUp } from './catchUp'
import { LIMITS } from './wires'

type Digest = Parameters<ReturnType<typeof createCatchUp>['digest']>[1]
const digest = (keys: string[], statsDays?: string[]) => ({ type: 'gdmw:sync-digest', keys, ...(statsDays && { statsDays }) }) as Digest
const full = Array.from({ length: LIMITS.syncKeys }, (_, index) => `key-${index}`)
let changed: ReturnType<typeof vi.fn<() => void>>
let sync: ReturnType<typeof createCatchUp>

beforeEach(() => { vi.useFakeTimers(); changed = vi.fn<() => void>(); sync = createCatchUp(changed) })
afterEach(() => { sync.reset(); vi.useRealTimers() })

it('waits for every announced record and reports each change once', () => {
  sync.connected('a')
  expect(sync.get()).toBe(false)
  sync.digest('a', digest(['x', 'y', 'z']), ['x', 'y'])
  sync.received(['x'])
  expect(sync.get()).toBe(false)
  sync.received(['y'])
  expect(sync.get()).toBe(true)
  expect(changed).toHaveBeenCalledOnce()
  sync.digest('a', digest(['new']), ['new'])
  expect(sync.get()).toBe(false)
  sync.received(['new'])
  expect(sync.get()).toBe(true)
  expect(changed).toHaveBeenCalledTimes(3)
})

it('waits for the digest of each peer present at first, but not for later visitors', () => {
  sync.connected('a')
  sync.connected('b')
  sync.digest('a', digest(['x']), [])
  expect(sync.get()).toBe(false)
  sync.digest('b', digest(['x']), [])
  expect(sync.get()).toBe(true)
  sync.connected('empty visitor')
  expect(sync.get()).toBe(true)
})

it('goes on without a silent peer after a while, but never without any history', () => {
  sync.connected('silent')
  vi.advanceTimersByTime(CATCH_UP_WAIT_MS)
  expect(sync.get()).toBe(false)
  sync.connected('a')
  sync.connected('silent too')
  sync.digest('a', digest(['x']), [])
  expect(sync.get()).toBe(false)
  vi.advanceTimersByTime(CATCH_UP_WAIT_MS)
  expect(sync.get()).toBe(true)
})

it('expects more after a full digest until a shorter one, statistics or silence ends it', () => {
  const start = () => { sync.reset(); sync.connected('a'); sync.digest('a', digest(full), []); expect(sync.get()).toBe(false) }
  start()
  sync.digest('a', digest(['x']), [])
  expect(sync.get()).toBe(true)
  start()
  sync.digest('a', digest(['s'], ['2026-12-28']), ['s'])
  expect(sync.get()).toBe(true)
  start()
  vi.advanceTimersByTime(CATCH_UP_WAIT_MS)
  expect(sync.get()).toBe(true)
})

it('stops waiting for a record it cannot read, even though peers keep announcing it', () => {
  sync.connected('a')
  sync.digest('a', digest(['x', 'unreadable']), ['x', 'unreadable'])
  vi.advanceTimersByTime(CATCH_UP_WAIT_MS - 1)
  sync.received(['x'])
  sync.digest('a', digest(['x', 'unreadable']), ['unreadable'])
  vi.advanceTimersByTime(CATCH_UP_WAIT_MS - 1)
  sync.digest('a', digest(['x', 'unreadable']), ['unreadable'])
  expect(sync.get()).toBe(false)
  vi.advanceTimersByTime(1)
  expect(sync.get()).toBe(true)
  sync.digest('a', digest(['x', 'unreadable']), ['unreadable'])
  expect(sync.get()).toBe(true)
  sync.reset()
  expect(sync.get()).toBe(false)
})

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createCatchUp } from './catchUp'
import { LIMITS } from './wires'

type Digest = Parameters<ReturnType<typeof createCatchUp>['digest']>[1]
const digest = (keys: string[], statsDays?: string[]) => ({ type: 'gdmw:sync-digest', keys, ...(statsDays && { statsDays }) }) as Digest
const full = Array.from({ length: LIMITS.syncKeys }, (_, index) => `key-${index}`)
const HOUR = 60 * 60_000
let changed: ReturnType<typeof vi.fn<() => void>>
let store: Set<string>
let sync: ReturnType<typeof createCatchUp>
const receive = (...keys: string[]) => { for (const key of keys) store.add(key); sync.received(keys) }

beforeEach(() => {
  vi.useFakeTimers()
  changed = vi.fn<() => void>()
  store = new Set()
  sync = createCatchUp({ has: key => store.has(key), changed })
})
afterEach(() => vi.useRealTimers())

it('waits for every announced record and reports each change once', () => {
  sync.connected('a')
  expect(sync.get()).toBe(false)
  sync.digest('a', digest(['x', 'y', 'z']), ['x', 'y'])
  receive('x')
  expect(sync.get()).toBe(false)
  receive('y')
  expect(sync.get()).toBe(true)
  expect(changed).toHaveBeenCalledOnce()
  sync.digest('a', digest(['new']), ['new'])
  expect(sync.get()).toBe(false)
  receive('new')
  expect(sync.get()).toBe(true)
  expect(changed).toHaveBeenCalledTimes(3)
})

it('waits for the digest of every connected peer however long it takes, including later ones', () => {
  sync.connected('a')
  sync.connected('b')
  sync.digest('a', digest(['x']), [])
  vi.advanceTimersByTime(HOUR)
  expect(sync.get()).toBe(false)
  sync.digest('b', digest(['x']), [])
  expect(sync.get()).toBe(true)
  sync.connected('later')
  vi.advanceTimersByTime(HOUR)
  expect(sync.get()).toBe(false)
  sync.disconnected('later')
  expect(sync.get()).toBe(true)
})

it('expects more after a full digest until a shorter one or statistics end it', () => {
  for (const end of [digest(['x']), digest(['s'], ['2026-12-28'])]) {
    sync.reset()
    sync.connected('a')
    sync.digest('a', digest(full), [])
    vi.advanceTimersByTime(HOUR)
    expect(sync.get()).toBe(false)
    sync.digest('a', end, end.statsDays ? ['s'] : [])
    expect(sync.get()).toBe(true)
  }
})

it('waits again while a peer that had finished lists its history anew in several digests', () => {
  sync.connected('a')
  sync.digest('a', digest(full), [])
  sync.digest('a', digest(['x']), [])
  expect(sync.get()).toBe(true)
  sync.digest('a', digest(full), [])
  vi.advanceTimersByTime(HOUR)
  expect(sync.get()).toBe(false)
  sync.digest('a', digest(full), ['key-1'])
  receive('key-1')
  expect(sync.get()).toBe(false)
  sync.digest('a', digest(['x', 'response']), ['response'])
  expect(sync.get()).toBe(false)
  receive('response')
  expect(sync.get()).toBe(true)
  expect(changed).toHaveBeenCalledTimes(3)
})

it('never gives up on a record that has not arrived, whatever time passes or peers repeat', () => {
  sync.connected('a')
  sync.connected('b')
  sync.digest('b', digest(['x']), ['x'])
  for (let round = 0; round < 5; round++) {
    sync.digest('a', digest(['x', 'missing']), ['missing'])
    receive('x')
    vi.advanceTimersByTime(30_000)
    expect(sync.get()).toBe(false)
  }
  sync.disconnected('a')
  expect(sync.get()).toBe(false)
  sync.reset()
  sync.connected('c')
  sync.digest('c', digest(['x']), [])
  expect(sync.get()).toBe(false)
  receive('missing')
  expect(sync.get()).toBe(true)
  expect(changed).toHaveBeenCalledOnce()
})

it('accepts records that came another way, or were read but not kept', () => {
  sync.connected('a')
  sync.digest('a', digest(['restored', 'replaced']), ['restored', 'replaced'])
  sync.received(['replaced'])
  store.add('restored')
  sync.digest('a', digest(['restored', 'replaced']), ['replaced'])
  expect(sync.get()).toBe(true)
})

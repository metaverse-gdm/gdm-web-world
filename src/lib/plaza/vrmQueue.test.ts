import { expect, it, vi } from 'vitest'
import { createVrmQueue } from './vrmQueue'

type Model = { ref: string }
const targets = (...refs: string[]) => refs.map((ref, i) => ({ id: String(i), ref }))

it('loads progressively, bounds concurrency and caps the number of active avatars', async () => {
  const resolvers: ((model: Model) => void)[] = []
  const load = vi.fn<(ref: string) => Promise<Model>>(() => new Promise<Model>(resolve => resolvers.push(resolve)))
  const change = vi.fn(), release = vi.fn()
  const queue = createVrmQueue({ load, change, release })
  queue.setTargets(targets('a', 'b', 'c', 'd'), 3)
  expect(load).not.toHaveBeenCalled()
  queue.setPaused(false)
  await vi.waitFor(() => expect(load.mock.calls).toEqual([['a'], ['b']]))
  resolvers[0]({ ref: 'a' })
  await vi.waitFor(() => expect(load.mock.calls).toEqual([['a'], ['b'], ['c']]))
  expect(change).toHaveBeenCalledWith('0', { ref: 'a' })
  queue.setPaused(true)
  resolvers[1]({ ref: 'b' })
  resolvers[2]({ ref: 'c' })
  await vi.waitFor(() => expect(change).toHaveBeenCalledTimes(3))
  queue.setTargets(targets('a', 'b', 'c', 'd'), 1)
  expect(change).toHaveBeenCalledWith('1')
  expect(change).toHaveBeenCalledWith('2')
  expect(release).toHaveBeenCalledTimes(2)
  queue.dispose()
  expect(release).toHaveBeenCalledTimes(3)
})

it('reuses a cached parsed model, but never attaches a single rig to two members', async () => {
  const load = vi.fn(async (ref: string) => ({ ref }))
  const change = vi.fn(), release = vi.fn()
  const queue = createVrmQueue({ load, change, release })
  queue.setPaused(false)
  queue.setTargets(targets('a'), 2)
  await vi.waitFor(() => expect(change).toHaveBeenCalledTimes(1))
  const first = change.mock.calls[0][1]
  queue.setTargets(targets('a'), 2)
  queue.setTargets([{ id: 'other', ref: 'a' }, { id: 'duplicate', ref: 'a' }], 2)
  await vi.waitFor(() => expect(change).toHaveBeenCalledTimes(4))
  expect(change.mock.calls[2][1]).toBe(first)
  expect(change.mock.calls[3][1]).not.toBe(first)
  expect(load).toHaveBeenCalledTimes(2)
  queue.dispose()
  expect(release).toHaveBeenCalledTimes(2)
})

it('keeps failed avatars on billboards, warns once per ref, and releases stale or late results', async () => {
  let finish!: (model: Model) => void
  const load = vi.fn(async (ref: string) => {
    if (ref === 'bad') throw new Error('unavailable')
    return new Promise<Model>(resolve => { finish = resolve })
  })
  const change = vi.fn(), release = vi.fn(), warn = vi.fn()
  const queue = createVrmQueue({ load, change, release, warn, concurrency: 1 })
  queue.setPaused(false)
  queue.setTargets(targets('bad', 'late', 'bad'), 3)
  await vi.waitFor(() => expect(load.mock.calls).toEqual([['bad'], ['late']]))
  expect(warn).toHaveBeenCalledOnce()
  expect(change).not.toHaveBeenCalled()
  queue.setTargets([], 3)
  queue.dispose()
  finish({ ref: 'late' })
  await vi.waitFor(() => expect(release).toHaveBeenCalledExactlyOnceWith({ ref: 'late' }))
  expect(change).not.toHaveBeenCalled()
})

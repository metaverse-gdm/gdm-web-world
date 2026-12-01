import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { approve, identities } from '../../test/fixtures'
import { deriveCatalog } from '../catalogStore'
import type { Runtime } from '../runtime'
import * as backend from './gdmBackend'
import { makeWire } from '../wires'
import { useMembers, useProfile, useProfileImageUrl } from './index'

afterEach(() => vi.restoreAllMocks())

it('reads the current profile and members, refreshes on notification and unsubscribes', async () => {
  const [admin, member] = await identities()
  const grant = await approve(admin, member, 'member', 10)
  const record = await makeWire(member, { type: 'gdmw:profile', displayName: 'Member', updatedAt: 20 })
  let catalog = deriveCatalog([], [admin.did], 100)
  const listeners = new Set<() => void>()
  const subscribe = vi.fn((listener: () => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  })
  const runtime = { getCatalog: () => catalog, subscribe } as unknown as Runtime
  const host = document.body.appendChild(document.createElement('div'))
  function Identity({ did }: { did: string }) {
    const profile = useProfile(did, runtime)
    const members = useMembers(runtime)
    return <div>{profile?.displayName ?? 'Missing'}:{members.length}</div>
  }
  try {
    act(() => render(<Identity did={member.did} />, host))
    expect(host.textContent).toBe('Missing:1')
    act(() => {
      catalog = deriveCatalog([grant, record], [admin.did], 100)
      for (const listener of listeners) listener()
    })
    expect(host.textContent).toBe('Member:2')
    act(() => render(<Identity did={admin.did} />, host))
    expect(host.textContent).toBe('Missing:2')
    expect(subscribe).toHaveBeenCalledTimes(2)
  } finally {
    act(() => render(null, host))
    host.remove()
  }
  expect(listeners.size).toBe(0)
})

it('loads image URLs, revokes them on CID changes, and ignores stale loads', async () => {
  const pending = new Map<string, (url: string) => void>()
  const load = vi.spyOn(backend, 'loadLegacyProfileImage').mockImplementation(cid => new Promise(resolve => pending.set(cid, resolve)))
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const host = document.body.appendChild(document.createElement('div'))
  function Image({ cid }: { cid?: string }) {
    return <div>{useProfileImageUrl(cid, true) ?? 'Fallback'}</div>
  }
  try {
    act(() => render(<Image />, host))
    expect(load).not.toHaveBeenCalled()
    act(() => render(<Image cid="first" />, host))
    expect(host.textContent).toBe('Fallback')
    await act(async () => pending.get('first')?.('blob:first'))
    expect(host.textContent).toBe('blob:first')
    act(() => render(<Image cid="second" />, host))
    expect(host.textContent).toBe('Fallback')
    expect(revoke).toHaveBeenCalledWith('blob:first')
    act(() => render(<Image cid="first" />, host))
    expect(host.textContent).toBe('Fallback')
    await act(async () => pending.get('second')?.('blob:late'))
    expect(revoke).toHaveBeenCalledWith('blob:late')
    expect(host.textContent).toBe('Fallback')
    await act(async () => pending.get('first')?.('blob:new'))
    expect(host.textContent).toBe('blob:new')
    load.mockRejectedValueOnce(new Error('Unavailable'))
    await act(async () => render(<Image cid="missing" />, host))
    expect(host.textContent).toBe('Fallback')
    expect(revoke).toHaveBeenCalledWith('blob:new')
    act(() => render(<Image cid="last" />, host))
    await act(async () => pending.get('last')?.('blob:last'))
    expect(host.textContent).toBe('blob:last')
  } finally {
    act(() => render(null, host))
    host.remove()
  }
  expect(revoke).toHaveBeenCalledWith('blob:last')
})

import { afterEach, expect, it, vi } from 'vitest'
import { identities, PROJECT_ID } from '../test/fixtures'
import { PRESENCE_DISCONNECT_GRACE_MS, PRESENCE_HEARTBEAT_MS, PRESENCE_PLAY_LIMIT_MS } from './presence'
import { createPresenceRuntime } from './presenceRuntime'
import { makeWire, personId } from './wires'
import type { PresenceWire } from './wires'

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

it('announces only when joined and approved, sends directly, refreshes and stops on dispose', async () => {
  const [self, other, stranger] = await identities()
  vi.useFakeTimers()
  const members = new Set([other.did])
  let joined = false
  const send = vi.fn<(to: string | null, wire: PresenceWire) => void>()
  const changed = vi.fn()
  const presence = createPresenceRuntime({ identity: self, selfId: () => self.did, isMember: did => members.has(did),
    joined: () => joined, send, changed })
  try {
    presence.refresh()
    expect(presence.onlineMembers()).toEqual([])
    members.add(self.did)
    presence.refresh()
    expect(presence.get(self.did)?.activity).toBe('online')
    expect(send).not.toHaveBeenCalled()
    joined = true
    presence.refresh()
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(null, expect.objectContaining({ type: 'gdmw:presence', activity: 'online' })))
    expect(personId(send.mock.calls[0][1])).toBe(self.did)
    send.mockClear()
    presence.announce('new-peer')
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith('new-peer', expect.objectContaining({ activity: 'online' })))
    send.mockClear()
    await vi.advanceTimersByTimeAsync(PRESENCE_HEARTBEAT_MS)
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(null, expect.objectContaining({ activity: 'online' })))
    send.mockClear()
    presence.setPlaying(PROJECT_ID)
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(null, expect.objectContaining({ activity: 'playing', projectId: PROJECT_ID })))
    const hidden = vi.spyOn(document, 'hidden', 'get')
    hidden.mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(null, expect.objectContaining({ activity: 'online' })))
    expect(presence.get(self.did)?.activity).toBe('online')
    const stop = presence.startDeveloping()
    expect(presence.get(self.did)?.activity).toBe('developing')
    stop()
    expect(presence.get(self.did)?.activity).toBe('online')

    const now = Date.now()
    const heartbeat = (identity: typeof self) => makeWire(identity, { type: 'gdmw:presence', activity: 'online', since: now, sentAt: now })
    presence.receive('unknown-node', await heartbeat(stranger))
    expect(presence.get(stranger.did)).toBeUndefined()
    presence.receive('other-node', await heartbeat(other))
    expect(presence.onlineMembers()).toEqual([self.did, other.did])
    presence.disconnect('other-node')
    changed.mockClear()
    await vi.advanceTimersByTimeAsync(PRESENCE_DISCONNECT_GRACE_MS)
    expect(changed).toHaveBeenCalled()
    expect(presence.get(other.did)).toBeUndefined()
    presence.setPlaying(PROJECT_ID)
    // Do not send hundreds of heartbeats while testing the automatic play expiry.
    joined = false
    await vi.advanceTimersByTimeAsync(PRESENCE_PLAY_LIMIT_MS)
    expect(presence.get(self.did)?.activity).toBe('online')
    presence.dispose()
    send.mockClear()
    joined = true
    await vi.advanceTimersByTimeAsync(PRESENCE_HEARTBEAT_MS)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(send).not.toHaveBeenCalled()
  } finally { presence.dispose() }
})

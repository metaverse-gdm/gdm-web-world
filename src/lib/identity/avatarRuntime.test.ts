import { afterEach, expect, it, vi } from 'vitest'
import { acceptAvatarMessage } from '@tik-choco/mistseed/profile'
import { GLOBAL_ROOM_ID } from '../../config'
import { identities, approve, revoke } from '../../test/fixtures'
import { sealedRef } from '../../test/vrm'
import { deriveCatalog } from '../catalogStore'
import { makeWire, readRecord, readWire } from '../wires'
import type { AvatarRightsWire } from '../wires'
import { createAvatarRuntime } from './avatarRuntime'
import { settingKey } from './vrmSettings'

afterEach(() => { vi.useRealTimers(); localStorage.clear() })

it('sends key-free handshakes, then directed pairs on join, edit and heartbeat, and clears on removal', async () => {
  const [self, remote, outsider] = await identities()
  const members = new Set([self.did, remote.did]), peers: string[] = []
  const model = { vrmRef: sealedRef('model'), sha256: 'a'.repeat(64), standin: false,
    verdict: 'invalid', termsVersion: 1, attestedAt: Date.now() }
  localStorage.setItem(settingKey(self.did), JSON.stringify(model))
  const sendAvatar = vi.fn<(peer: string, raw: string) => void>(), sendRights = vi.fn<(to: string, wire: AvatarRightsWire) => void>()
  const r = createAvatarRuntime({ identity: self, self: () => ({ id: self.did }), nodeId: () => 'sender', peers: () => peers,
    approved: did => members.has(did), blocks: () => new Set(), sendAvatar, sendRights, changed: vi.fn() })
  try {
    r.refresh()
    expect(sendRights).not.toHaveBeenCalled()
    peers.push('target')
    r.announce('target')
    await vi.waitFor(() => expect(sendRights).toHaveBeenCalledTimes(1))
    const hello = sendRights.mock.calls[0][1]
    expect(hello.sha256).toBeUndefined()
    expect(JSON.stringify(hello)).not.toContain(model.vrmRef)
    expect(readRecord(hello)).toBeUndefined()
    expect(readWire({ ...hello, standinVrm: true })).toBeUndefined()
    const identify = (id: typeof self, peer: string) => makeWire(id, { type: 'gdmw:avatar-rights', peerId: peer,
      sentAt: Date.now(), standinVrm: false, attested: false })
    r.identify('target', await identify(outsider, 'target'))
    r.identify('target', await identify(remote, 'other'))
    expect(sendAvatar).not.toHaveBeenCalled()
    r.identify('target', await identify(remote, 'target'))
    await vi.waitFor(() => expect(sendAvatar).toHaveBeenCalledTimes(1))
    const [to, raw] = sendAvatar.mock.calls[0]
    expect(to).toBe('target')
    const envelope = await acceptAvatarMessage(raw, { roomId: GLOBAL_ROOM_ID, senderPeerId: 'sender', selfPeerId: 'target' })
    expect(envelope.ok && envelope.body).toEqual({ vrmRef: model.vrmRef, vrmChecksum: model.sha256 })
    expect(sendRights.mock.calls.at(-1)![1]).toMatchObject({ sentAt: envelope.ok && envelope.envelope.ts, attested: true, standinVrm: false })
    r.standin(true)
    await vi.waitFor(() => expect(sendRights.mock.calls.at(-1)![1].standinVrm).toBe(true))
    sendAvatar.mockClear()
    r.remove()
    await vi.waitFor(() => expect(sendRights.mock.calls.at(-1)![1].cleared).toBe(true))
    expect(sendAvatar).not.toHaveBeenCalled()
  } finally { r.dispose() }
})

it('refreshes every 60 seconds only while joined and approved and stops on dispose', async () => {
  const [self, remote] = await identities()
  vi.useFakeTimers()
  const members = new Set([self.did, remote.did])
  let joined = true
  localStorage.setItem(settingKey(self.did), JSON.stringify({ vrmRef: sealedRef('model'), sha256: 'a'.repeat(64), standin: false,
    verdict: 'redistributable', termsVersion: 1, attestedAt: Date.now() }))
  const sendAvatar = vi.fn()
  const r = createAvatarRuntime({ identity: self, self: () => ({ id: self.did }), nodeId: () => 'sender', peers: () => joined ? ['target'] : [],
    approved: did => members.has(did), blocks: () => new Set(), sendAvatar, sendRights: vi.fn(), changed: vi.fn() })
  try {
    r.identify('target', await makeWire(remote, { type: 'gdmw:avatar-rights', peerId: 'target', sentAt: Date.now(), standinVrm: false, attested: false }))
    await vi.waitFor(() => expect(sendAvatar).toHaveBeenCalledTimes(1))
    await vi.advanceTimersByTimeAsync(60_000)
    await vi.waitFor(() => expect(sendAvatar).toHaveBeenCalledTimes(2))
    members.delete(self.did)
    r.announce('target')
    joined = false
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sendAvatar).toHaveBeenCalledTimes(2)
  } finally { r.dispose() }
  expect(vi.getTimerCount()).toBe(0)
})

it('derives only admin blocks, retains historical admin decisions, and rejects ambiguous keys', async () => {
  const [root, admin, member] = await identities()
  const sha256 = 'b'.repeat(64)
  const own = await makeWire(root, { type: 'gdmw:avatar-block', cid: 'model-cid', blockedAt: 10 })
  const former = await makeWire(admin, { type: 'gdmw:avatar-block', sha256, blockedAt: 20, reason: 'Rights holder request' })
  const denied = await makeWire(member, { type: 'gdmw:avatar-block', cid: 'forged', blockedAt: 20 })
  expect(readRecord(own)).toEqual(own)
  for (const fields of [{ sha256, cid: 'extra' }, { sha256: 'bad' }, { cid: sealedRef('key') }, {}]) {
    await expect(makeWire(root, { type: 'gdmw:avatar-block', ...fields, blockedAt: 10 })).rejects.toThrow()
  }
  const records = [own, former, denied, await approve(root, admin, 'admin', 5), await revoke(root, admin, 30), await approve(root, member, 'member', 5)]
  expect(deriveCatalog(records.reverse(), [root.did], 40).avatarBlocks).toEqual(new Set([sha256, 'model-cid']))
})

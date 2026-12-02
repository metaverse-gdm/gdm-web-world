import { afterEach, expect, it, vi } from 'vitest'
import { buildAvatarMessage } from '@tik-choco/mistseed/profile'
import { GLOBAL_ROOM_ID } from '../../config'
import { identities } from '../../test/fixtures'
import { sealedRef } from '../../test/vrm'
import { makeWire } from '../wires'
import { createSharedAvatars, getVrmRef } from './sharedAvatars'
import { memoryKey, readMemory } from './vrmMemory'

afterEach(() => localStorage.clear())
it.each([true, false])('requires matching signed consent in either arrival order and forgets withdrawals (policy first %s)', async first => {
  const [owner] = await identities()
  const peers = new Set([owner.did])
  const approved = (did: string) => peers.has(did)
  const store = createSharedAvatars(approved, vi.fn())
  const ts = Date.now(), vrmRef = sealedRef('one'), sha256 = 'e'.repeat(64)
  const policy = (when: number, standinVrm: boolean) => makeWire(owner, { type: 'gdmw:avatar-rights', peerId: 'sender', sentAt: when, sha256, standinVrm, attested: true })
  const avatar = async (when: number) => new TextEncoder().encode(JSON.stringify(await buildAvatarMessage(owner, {
    roomId: GLOBAL_ROOM_ID, peerId: 'sender', now: when, body: { vrmRef, vrmChecksum: sha256 },
  })))
  const allow = await policy(ts, true)
  const receive = async (when: number) => store.receive(await avatar(when), GLOBAL_ROOM_ID, 'sender', 'self')
  try {
    store.receiveRights('wrong-peer', allow)
    if (first) store.receiveRights('sender', allow)
    else await receive(ts)
    expect(readMemory().size).toBe(0)
    if (first) await receive(ts)
    else store.receiveRights('sender', allow)
    expect(readMemory().get(owner.did)).toMatchObject({ vrmRef, sha256, ts, attested: true })
    store.disconnect('sender')
    const roles = new Map([[owner.did, 'member' as const]])
    const restored = createSharedAvatars(approved, vi.fn())
    const cat = { roles, sharedAvatars: restored.bodies() }
    expect(getVrmRef(owner.did, cat, true)).toBeUndefined()
    expect(getVrmRef(owner.did, cat, false, false)).toBeUndefined()
    expect(getVrmRef(owner.did, cat, false, true)).toBe(vrmRef)
    restored.dispose()
    store.receiveRights('sender', await policy(ts + 1, false))
    expect(readMemory().size).toBe(0)
    store.receiveRights('sender', allow)
    await receive(ts)
    expect(readMemory().size).toBe(0)
    await receive(ts + 2)
    store.receiveRights('sender', await policy(ts + 2, true))
    expect(readMemory().size).toBe(1)
    const clear = await makeWire(owner, { type: 'gdmw:avatar-rights', peerId: 'sender', sentAt: ts + 3, cleared: true, standinVrm: false, attested: false })
    store.receiveRights('sender', clear)
    expect(store.bodies().size).toBe(0)
    expect(readMemory().size).toBe(0)
    const reloaded = createSharedAvatars(approved, vi.fn())
    reloaded.receiveRights('sender', allow)
    await reloaded.receive(await avatar(ts), GLOBAL_ROOM_ID, 'sender', 'self')
    expect(reloaded.bodies().size).toBe(0)
    expect(readMemory().size).toBe(0)
    reloaded.dispose()
    await receive(ts + 4)
    store.receiveRights('sender', await policy(ts + 4, true))
    peers.clear()
    expect(store.bodies().size).toBe(0)
    store.prune()
    expect(readMemory().size).toBe(0)
  } finally { store.dispose() }
})
it('loads only bounded, validated references and picks the newest per DID', async () => {
  const people = (await Promise.all(Array.from({ length: 13 }, identities))).flat()
  const base = { ts: Date.now() - 1000, digest: 'a'.repeat(64), sha256: 'b'.repeat(64), vrmRef: sealedRef('old'), attested: false }
  const rows = people.map((p, i) => ({ ...base, ts: base.ts + i, did: p.did }))
  const newest = { ...rows[1], ts: Date.now(), vrmRef: sealedRef('new') }
  localStorage.setItem(memoryKey, JSON.stringify([newest, ...rows, { ...newest, vrmRef: 'bare' }, { ...newest, did: 'invalid' }]))
  const result = readMemory()
  expect(result.size).toBe(64)
  expect(result.has(people[0].did)).toBe(false)
  expect(result.get(newest.did)?.vrmRef).toBe(newest.vrmRef)
})

it.each([false, true])('forgets the previous consent on an unaccompanied newer announcement (plaintext %s)', async plaintext => {
  const [owner] = await identities()
  const approved = (did: string) => did === owner.did
  const ts = Date.now(), sha256 = 'a'.repeat(64)
  const oldRef = sealedRef('old'), newRef = sealedRef('new')
  const avatar = async (ref: string, when: number) => new TextEncoder().encode(JSON.stringify(await buildAvatarMessage(owner, {
    roomId: GLOBAL_ROOM_ID, peerId: 'sender', now: when, body: { vrmRef: ref, vrmChecksum: sha256 },
  })))
  const rights = (when: number) => makeWire(owner, { type: 'gdmw:avatar-rights', peerId: 'sender', sentAt: when,
    sha256, standinVrm: true, attested: false })
  const old = await avatar(oldRef, ts), allow = await rights(ts)
  const store = createSharedAvatars(approved, vi.fn())
  try {
    store.receiveRights('sender', allow)
    await store.receive(old, GLOBAL_ROOM_ID, 'sender', 'self')
    expect(readMemory().get(owner.did)?.vrmRef).toBe(oldRef)
    const newer = await avatar(plaintext ? 'bare' : newRef, ts + 2)
    await store.receive(newer, GLOBAL_ROOM_ID, 'sender', 'self')
    expect(readMemory().size).toBe(0)
    expect(store.bodies().get(owner.did)?.vrmRef).toBe(plaintext ? undefined : newRef)
    const restored = createSharedAvatars(approved, vi.fn())
    try {
      restored.receiveRights('sender', allow)
      await restored.receive(old, GLOBAL_ROOM_ID, 'sender', 'self')
      expect(readMemory().size).toBe(0)
      if (!plaintext) {
        await restored.receive(newer, GLOBAL_ROOM_ID, 'sender', 'self')
        restored.receiveRights('sender', await rights(ts + 2))
        expect(readMemory().get(owner.did)?.vrmRef).toBe(newRef)
      }
    } finally { restored.dispose() }
  } finally { store.dispose() }
})

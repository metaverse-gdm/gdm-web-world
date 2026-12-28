import { expect, it, vi } from 'vitest'
import { buildAvatarMessage, buildProfileEnvelope } from '@tik-choco/mistseed/profile'
import { computePairingMac, pairingMacKey, pairingRoomId, requestDelegation, signDelegation } from '@tik-choco/mistai/identity'
import { GLOBAL_ROOM_ID } from '../config'
import { identities, upsert } from '../test/fixtures'
import { acquireRoom, createMistNode, EVENT_PEER_CONNECTED, EVENT_PEER_DISCONNECTED, EVENT_RAW, localNodeId } from './mistClient'
import { createNetwork } from './network'
import { createRuntime } from './runtime'
import { createHistorySync, decodeFrame, encodeFrame, recordChunks } from './sync'
import { LIMITS, makeWire, readWire } from './wires'

const mist = vi.hoisted(() => {
  const rooms = new Set<string>()
  return {
    rooms, create: vi.fn(), send: vi.fn(), storageGet: vi.fn(), storageAdd: vi.fn(),
    join: vi.fn(async (room: string) => { rooms.add(room) }),
    leave: vi.fn((room: string) => { rooms.delete(room) }),
    listener: undefined as ((type: number, from: string, data: unknown, room: string) => void) | undefined,
  }
})
vi.mock('@tik-choco/mistlib-web', () => ({
  MistNode: class {
    constructor() { mist.create() }
    async init() {}
    onEvent(cb: typeof mist.listener) { mist.listener = cb }
    isRoomJoined(room: string) { return mist.rooms.has(room) }
    joinRoomAsync = mist.join
    leaveRoom = mist.leave
    sendMessage = mist.send
  },
  DELIVERY_RELIABLE: 0, EVENT_RAW: 0, EVENT_PEER_CONNECTED: 2, EVENT_PEER_DISCONNECTED: 3,
  EVENT_ALL_CONNECTIONS_LOST: 9, EVENT_ROOM_JOINED: 10, EVENT_ROOM_JOIN_FAILED: 11, EVENT_ROOM_LEFT: 12,
  storage_add: mist.storageAdd, storage_get: mist.storageGet, storage_add_pinned: vi.fn(),
  storage_kv_get: vi.fn(), storage_kv_set: vi.fn(),
}))

it('reports being caught up only once the announced history has arrived, and forgets it with the last peer', async () => {
  const [self, author, forwarder] = await identities()
  const remote = await upsert(author)
  const store = new Set<string>()
  const seen: boolean[] = []
  const changed = vi.fn(view => { if (view.caughtUp) seen.push(store.has(remote.signature)) })
  const network = createNetwork({
    identity: self, snapshot: () => [], has: key => store.has(key), changed,
    receive: records => { for (const record of records) store.add(record.signature) },
    receiveConfig: vi.fn(), broadcastConfig: vi.fn(), receivePresence: vi.fn(), announcePresence: vi.fn(), peerDisconnected: vi.fn(),
  })
  const emit = (type: number, data: unknown) => mist.listener?.(type, 'history-peer', data, GLOBAL_ROOM_ID)
  const digest = encodeFrame(await makeWire(forwarder, { type: 'gdmw:sync-digest', keys: [remote.signature] }))
  try {
    network.start()
    await vi.waitFor(() => expect(changed).toHaveBeenLastCalledWith({ status: 'joined', peers: 0 }))
    for (const reply of [await makeWire(forwarder, { type: 'gdmw:sync-records', records: [remote] }), remote]) {
      store.clear()
      emit(EVENT_PEER_CONNECTED, 'joined')
      emit(EVENT_RAW, digest)
      expect(changed).toHaveBeenLastCalledWith({ status: 'joined', peers: 1 })
      emit(EVENT_RAW, encodeFrame(reply))
      expect(changed).toHaveBeenLastCalledWith({ status: 'joined', peers: 1, caughtUp: true })
      emit(EVENT_PEER_DISCONNECTED, 'left')
      expect(changed).toHaveBeenLastCalledWith({ status: 'joined', peers: 0 })
    }
    expect(seen).toEqual([true, true])
  } finally { network.dispose() }
})

it('is not caught up between the digests of a repeated listing that ends with a new record', async () => {
  const [self, author, forwarder] = await identities()
  const history = (await Promise.all(Array.from({ length: LIMITS.syncKeys + 2 }, (_, index) => upsert(author, { rev: index + 1 }))))
    .sort((a, b) => a.signature < b.signature ? -1 : 1)
  const added = history.pop()!
  const store = new Set(history.map(record => record.signature))
  const listed: Uint8Array[] = []
  const source = createHistorySync({ identity: forwarder, snapshot: () => history, has: () => true, receive: vi.fn(), isPeer: () => true,
    send: (_, wire) => { listed.push(encodeFrame(wire)) } })
  const changed = vi.fn()
  const network = createNetwork({
    identity: self, snapshot: () => [], has: key => store.has(key), changed,
    receive: records => { for (const record of records) store.add(record.signature) },
    receiveConfig: vi.fn(), broadcastConfig: vi.fn(), receivePresence: vi.fn(), announcePresence: vi.fn(), peerDisconnected: vi.fn(),
  })
  const emit = (type: number, data: unknown) => mist.listener?.(type, 'listing-peer', data, GLOBAL_ROOM_ID)
  const waiting = { status: 'joined', peers: 1 }
  try {
    network.start()
    await vi.waitFor(() => expect(changed).toHaveBeenLastCalledWith({ status: 'joined', peers: 0 }))
    emit(EVENT_PEER_CONNECTED, 'joined')
    await source.announce(null)
    history.push(added)
    await source.announce(null)
    expect(listed).toHaveLength(4)
    emit(EVENT_RAW, listed[0])
    expect(changed).toHaveBeenLastCalledWith(waiting)
    emit(EVENT_RAW, listed[1])
    expect(changed).toHaveBeenLastCalledWith({ ...waiting, caughtUp: true })
    emit(EVENT_RAW, listed[2])
    expect(changed).toHaveBeenLastCalledWith(waiting)
    emit(EVENT_RAW, listed[3])
    expect(changed).toHaveBeenLastCalledWith(waiting)
    emit(EVENT_RAW, encodeFrame(added))
    expect(changed).toHaveBeenLastCalledWith({ ...waiting, caughtUp: true })
  } finally { network.dispose() }
})

it('is not caught up when an announced record arrives in a form it cannot read', async () => {
  const [self, author, forwarder] = await identities()
  const remote = await upsert(author)
  const store = new Set<string>()
  const changed = vi.fn()
  const network = createNetwork({
    identity: self, snapshot: () => [], has: key => store.has(key), changed,
    receive: records => { for (const record of records) store.add(record.signature) },
    receiveConfig: vi.fn(), broadcastConfig: vi.fn(), receivePresence: vi.fn(), announcePresence: vi.fn(), peerDisconnected: vi.fn(),
  })
  const emit = (type: number, data: unknown) => mist.listener?.(type, 'odd-peer', data, GLOBAL_ROOM_ID)
  const batch = async (record: typeof remote) => encodeFrame(await makeWire(forwarder, { type: 'gdmw:sync-records', records: [record] }))
  try {
    network.start()
    await vi.waitFor(() => expect(changed).toHaveBeenLastCalledWith({ status: 'joined', peers: 0 }))
    emit(EVENT_PEER_CONNECTED, 'joined')
    emit(EVENT_RAW, encodeFrame(await makeWire(forwarder, { type: 'gdmw:sync-digest', keys: [remote.signature] })))
    emit(EVENT_RAW, await batch({ ...remote, title: 'Altered' }))
    expect(changed).toHaveBeenLastCalledWith({ status: 'joined', peers: 1 })
    emit(EVENT_RAW, await batch(remote))
    expect(changed).toHaveBeenLastCalledWith({ status: 'joined', peers: 1, caughtUp: true })
  } finally { network.dispose() }
})

it('joins one room and verifies replayed records without trusting their forwarder', async () => {
  const [self, author, forwarder] = await identities()
  const local = await upsert(self)
  const remote = await upsert(author, { title: 'Replay' })
  const received = vi.fn()
  const receiveConfig = vi.fn()
  const receivePresence = vi.fn()
  const announcePresence = vi.fn()
  const announceAvatar = vi.fn()
  const peerDisconnected = vi.fn()
  const changed = vi.fn()
  const network = createNetwork({
    identity: self, snapshot: () => [local], has: key => key === local.signature,
    receive: received, receiveConfig, broadcastConfig: vi.fn(), changed, receivePresence, announcePresence, announceAvatar, peerDisconnected,
  })
  try {
    network.start()
    await vi.waitFor(() => expect(changed).toHaveBeenLastCalledWith({ status: 'joined', peers: 0 }))
    expect(mist.join).toHaveBeenCalledWith(GLOBAL_ROOM_ID)
    const emit = (type: number, data: unknown, room = GLOBAL_ROOM_ID) =>
      mist.listener?.(type, 'test-peer', data, room)
    emit(0, encodeFrame(remote), 'foreign-room')
    expect(received).not.toHaveBeenCalled()
    emit(2, 'joined')
    await vi.waitFor(() => {
      const packet = mist.send.mock.calls.find(([to]) => to === 'test-peer')
      expect(packet?.slice(2)).toEqual([0, GLOBAL_ROOM_ID])
      expect(readWire(decodeFrame(packet?.[1]))).toMatchObject({ type: 'gdmw:sync-digest', keys: [local.signature] })
    })
    expect(announcePresence).toHaveBeenCalledWith('test-peer')
    expect(announceAvatar).toHaveBeenCalledExactlyOnceWith('test-peer')
    const digest = await makeWire(forwarder, { type: 'gdmw:sync-digest', keys: [remote.signature, local.signature] })
    emit(0, encodeFrame(digest))
    await vi.waitFor(() => expect(mist.send.mock.calls.some(([, data]) => {
      const wire = readWire(decodeFrame(data))
      return wire?.type === 'gdmw:sync-want' && wire.keys.length === 1 && wire.keys[0] === remote.signature
    })).toBe(true))
    const batch = await makeWire(forwarder, { type: 'gdmw:sync-records', records: [{ ...remote, title: 'Forged' }, remote] })
    emit(0, encodeFrame(batch))
    expect(received).toHaveBeenLastCalledWith([remote], false)
    const profile = await makeWire(author, { type: 'gdmw:profile', displayName: 'Replay author', updatedAt: 25 })
    const withProfile = await makeWire(forwarder, {
      type: 'gdmw:sync-records', records: [remote, { ...profile, displayName: 'Forged' }, profile],
    })
    emit(0, encodeFrame(withProfile))
    expect(received).toHaveBeenLastCalledWith([remote, profile], false)
    emit(0, encodeFrame(remote))
    expect(received).toHaveBeenLastCalledWith([remote], true)
    const standin = await makeWire(author, { type: 'gdmw:standin', enabled: true, sources: { works: false, profile: false }, updatedAt: Date.now() })
    emit(0, encodeFrame(standin))
    expect(received).toHaveBeenLastCalledWith([standin], true)
    const config = await makeWire(author, {
      type: 'gdmw:vault-config', config: { mode: 'custom', room: 'escrow', rev: 1, by: author.did },
    })
    emit(0, encodeFrame(config), 'foreign-room')
    emit(0, encodeFrame({ ...config, config: { ...config.config, room: 'forged' } }))
    expect(receiveConfig).not.toHaveBeenCalled()
    emit(0, encodeFrame(config))
    expect(receiveConfig).toHaveBeenCalledWith(config)
    const now = Date.now()
    const presence = await makeWire(author, { type: 'gdmw:presence', activity: 'playing', projectId: remote.projectId, since: now, sentAt: now })
    const calls = received.mock.calls.length
    emit(0, encodeFrame(presence))
    expect(receivePresence).toHaveBeenCalledWith('test-peer', presence)
    expect(received).toHaveBeenCalledTimes(calls)
    emit(3, 'left')
    expect(peerDisconnected).toHaveBeenCalledWith('test-peer')
    expect(changed).toHaveBeenLastCalledWith({ status: 'joined', peers: 0 })
  } finally { network.dispose() }
  await vi.waitFor(() => expect(mist.leave).toHaveBeenCalledWith(GLOBAL_ROOM_ID))
})

it('waits for the 200 ms join announcement and routes verified avatar rights only on their own room and peer', async () => {
  const [self, peer] = await identities()
  vi.useFakeTimers()
  const announceAvatar = vi.fn(), receiveAvatarRights = vi.fn(), receive = vi.fn()
  const network = createNetwork({ identity: self, snapshot: () => [], has: () => false, changed: vi.fn(), receive,
    receiveConfig: vi.fn(), broadcastConfig: vi.fn(), receivePresence: vi.fn(), announcePresence: vi.fn(), peerDisconnected: vi.fn(),
    announceAvatar, receiveAvatarRights })
  try {
    network.start()
    await vi.waitFor(() => expect(mist.rooms.has(GLOBAL_ROOM_ID)).toBe(true))
    mist.listener?.(2, 'avatar-peer', null, GLOBAL_ROOM_ID)
    await vi.advanceTimersByTimeAsync(199)
    expect(announceAvatar).not.toHaveBeenCalled()
    expect(network.avatarPeers()).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(announceAvatar).toHaveBeenCalledExactlyOnceWith('avatar-peer')
    const rights = await makeWire(peer, { type: 'gdmw:avatar-rights', peerId: 'avatar-peer', sentAt: Date.now(),
      standinVrm: false, attested: false, cleared: true })
    mist.listener?.(0, 'avatar-peer', encodeFrame(rights), 'foreign-room')
    mist.listener?.(0, 'another-peer', encodeFrame(rights), GLOBAL_ROOM_ID)
    mist.listener?.(0, 'avatar-peer', encodeFrame({ ...rights, peerId: 'forged' }), GLOBAL_ROOM_ID)
    expect(receiveAvatarRights).not.toHaveBeenCalled()
    mist.listener?.(0, 'avatar-peer', encodeFrame(rights), GLOBAL_ROOM_ID)
    expect(receiveAvatarRights).toHaveBeenCalledExactlyOnceWith('avatar-peer', rights)
    expect(receive).not.toHaveBeenCalled()
    mist.listener?.(3, 'avatar-peer', null, GLOBAL_ROOM_ID)
    expect(network.avatarPeers()).toEqual([])
  } finally { network.dispose(); vi.useRealTimers() }
})

it('bounds sync frames by UTF-8 byte size', async () => {
  const [author] = await identities()
  const description = '日'.repeat(LIMITS.description)
  const translation = { title: '漢'.repeat(LIMITS.title), summary: '語'.repeat(LIMITS.summary), description }
  const records = await Promise.all(Array.from({ length: 4 }, (_, rev) =>
    upsert(author, { description, lang: 'ja', translations: { en: translation, zh: translation }, rev: rev + 1 })))
  expect(encodeFrame(records[0]).byteLength).toBeGreaterThan(24 * 1024)
  const batches = [...recordChunks(records)]
  expect(batches.length).toBeGreaterThan(1)
  expect(batches.flat()).toEqual(records)
  for (const chunk of batches) {
    const wire = await makeWire(author, { type: 'gdmw:sync-records', records: chunk })
    expect(encodeFrame(wire).byteLength).toBeLessThanOrEqual(LIMITS.wireBytes)
    expect(readWire(decodeFrame(encodeFrame(wire)))).toEqual(wire)
  }
  expect(decodeFrame(new Uint8Array(LIMITS.wireBytes + 1))).toBeUndefined()
})

it('routes shared profile envelopes as standalone original bytes without affecting v1 digest sync', async () => {
  const [self, author] = await identities()
  const legacy = await makeWire(author, { type: 'gdmw:profile', displayName: 'Legacy', updatedAt: 10 })
  const profile = await buildProfileEnvelope(author, { body: { displayName: 'Shared' }, now: 20 })
  const raw = JSON.stringify(profile, null, 2)
  const bytes = new TextEncoder().encode(raw)
  const receive = vi.fn()
  const receiveProfile = vi.fn()
  const receiveAvatar = vi.fn()
  const avatar = new TextEncoder().encode(JSON.stringify(await buildAvatarMessage(author, {
    roomId: GLOBAL_ROOM_ID, peerId: 'shared-peer', now: Date.now(), body: { vrmRef: 'model-cid' },
  })))
  const changed = vi.fn()
  const network = createNetwork({ identity: self, snapshot: () => [legacy], has: () => false, receive,
    receiveConfig: vi.fn(), broadcastConfig: vi.fn(), receivePresence: vi.fn(), announcePresence: vi.fn(), peerDisconnected: vi.fn(), changed,
    profileSnapshot: () => [raw], receiveProfile, receiveAvatar })
  try {
    network.start()
    await vi.waitFor(() => expect(changed).toHaveBeenLastCalledWith({ status: 'joined', peers: 0 }))
    mist.listener?.(EVENT_RAW, 'shared-peer', bytes, 'foreign-room')
    mist.listener?.(EVENT_RAW, 'shared-peer', avatar, GLOBAL_ROOM_ID)
    expect(receiveProfile).not.toHaveBeenCalled()
    expect(receiveAvatar).not.toHaveBeenCalled()
    mist.listener?.(2, 'shared-peer', null, GLOBAL_ROOM_ID)
    mist.listener?.(EVENT_RAW, 'shared-peer', avatar, 'foreign-room')
    expect(receiveAvatar).not.toHaveBeenCalled()
    mist.listener?.(EVENT_RAW, 'shared-peer', avatar, GLOBAL_ROOM_ID)
    expect(receiveAvatar).toHaveBeenCalledExactlyOnceWith(avatar, GLOBAL_ROOM_ID, 'shared-peer', localNodeId())
    mist.listener?.(EVENT_RAW, 'shared-peer', bytes, GLOBAL_ROOM_ID)
    expect(receiveProfile).toHaveBeenCalledExactlyOnceWith(bytes)
    expect(receive).not.toHaveBeenCalled()
    mist.listener?.(EVENT_RAW, 'shared-peer', encodeFrame(legacy), GLOBAL_ROOM_ID)
    expect(receive).toHaveBeenCalledWith([legacy], true)
    await vi.waitFor(() => {
      const packets = mist.send.mock.calls.filter(([to]) => to === 'shared-peer')
      expect(packets.some(([, data]) => new TextDecoder().decode(data) === raw)).toBe(true)
      expect(packets.some(([, data]) => readWire(decodeFrame(data))?.type === 'gdmw:sync-digest')).toBe(true)
    })
  } finally { network.dispose() }
})

it('shares the engine and leases pairing rooms independently of the global room', async () => {
  const global = acquireRoom(GLOBAL_ROOM_ID)
  const pairing = createMistNode()
  const second = createMistNode()
  const listener = vi.fn()
  const room = 'test-pairing'
  const bytes = new Uint8Array([1, 2, 3])
  try {
    await global.ready
    await pairing.init()
    pairing.onEvent(listener)
    pairing.joinRoom(room)
    pairing.sendMessage(null, bytes)
    await second.joinRoomAsync?.(room)
    expect(mist.send).toHaveBeenCalledWith(null, bytes, 0, room)
    expect(mist.create).toHaveBeenCalledTimes(1)
    expect(mist.join.mock.calls.filter(([joined]) => joined === room)).toHaveLength(1)

    mist.listener?.(EVENT_RAW, 'peer', bytes, GLOBAL_ROOM_ID)
    expect(listener).not.toHaveBeenCalled()
    mist.listener?.(EVENT_RAW, 'peer', bytes, room)
    expect(listener).toHaveBeenCalledWith(EVENT_RAW, 'peer', bytes, room)
    pairing.leaveRoom(room)
    await Promise.resolve()
    expect(mist.rooms.has(room)).toBe(true)
    second.leaveRoom(room)
    await vi.waitFor(() => expect(mist.rooms.has(room)).toBe(false))
    expect(mist.rooms.has(GLOBAL_ROOM_ID)).toBe(true)
  } finally {
    pairing.leaveRoom()
    second.leaveRoom()
    global.release()
  }
})

it('completes the mistai pairing exchange over the shared room adapter', async () => {
  const [root, leaf] = await identities()
  const code = '0123456789ABCDEF'
  const room = await pairingRoomId(code)
  const delegation = await signDelegation(root, leaf.did)
  const session = requestDelegation({ code, leaf: leaf.did, app: 'gdm-world', createNode: createMistNode, timeoutMs: 1000 })
  void session.catch(() => {})
  const request = await vi.waitFor(() => {
    const frame = mist.send.mock.calls.find(([, , , toRoom]) => toRoom === room)
    expect(frame).toBeDefined()
    return decodeFrame(frame?.[1]) as { nonce: string; leaf: string }
  })
  expect(request).toMatchObject({ type: 'tc-did-pair:request', leaf: leaf.did })
  const response = { v: 1, type: 'tc-did-pair:response', nonce: request.nonce, delegation }
  const mac = await computePairingMac(response, await pairingMacKey(code))
  mist.listener?.(EVENT_RAW, 'mock-mistl', encodeFrame({ ...response, mac }), room)
  await expect(session).resolves.toEqual(delegation)
  await vi.waitFor(() => expect(mist.rooms.has(room)).toBe(false))
})

const pointer = 'tc-shared-did-identity-cid-v1'
const mirror = 'gdm-world-did-identity-v1'
const cid = 'saved-identity'
const identityBytes = (identity: Awaited<ReturnType<typeof identities>>[number]) => new TextEncoder().encode(JSON.stringify(identity))
const connectPeer = (peer: string, room = GLOBAL_ROOM_ID) => mist.listener?.(EVENT_PEER_CONNECTED, peer, null, room)

it('starts with a local identity during a pre-connection timeout and switches after connecting', async () => {
  const [saved, local] = await identities()
  localStorage.setItem(pointer, cid)
  localStorage.setItem(mirror, JSON.stringify(local))
  mist.join.mockClear()
  mist.send.mockClear()
  mist.storageAdd.mockClear()
  mist.storageGet.mockReset().mockImplementationOnce(() => new Promise(() => {}))
    .mockResolvedValueOnce(identityBytes(saved))
  vi.useFakeTimers()
  const app = await createRuntime()
  const observedIdentity = vi.fn(() => app.getSelf().id)
  const off = app.subscribe(observedIdentity)
  try {
    await vi.advanceTimersByTimeAsync(0)
    expect(mist.storageGet).toHaveBeenCalledExactlyOnceWith(cid)
    expect(app.getSelf().id).toBe(local.did)
    expect(app.getNetwork()).toEqual({ status: 'joined', peers: 0 })

    await vi.advanceTimersByTimeAsync(10_000)
    connectPeer('pairing-peer', 'different-room')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mist.storageGet).toHaveBeenCalledExactlyOnceWith(cid)
    expect(app.identity.did).toBe(local.did)

    connectPeer('catalog-peer')
    await vi.advanceTimersByTimeAsync(4_999)
    expect(mist.storageGet).toHaveBeenCalledExactlyOnceWith(cid)
    await vi.advanceTimersByTimeAsync(1)
    expect(app.identity.did).toBe(saved.did)
    expect(app.getSelf().id).toBe(saved.did)
    expect(observedIdentity).toHaveLastReturnedWith(saved.did)
    expect(localStorage.getItem(mirror)).toBe(JSON.stringify(saved))

    await expect(app.requestApproval('Visitor', '')).resolves.toBe(true)
    const sent = mist.send.mock.calls.map(([, data]) => readWire(decodeFrame(data)))
    expect(sent).toContainEqual(expect.objectContaining({ type: 'gdmw:approval-request', fromId: saved.did }))

    connectPeer('another-catalog-peer')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(mist.storageGet.mock.calls).toEqual([[cid], [cid]])
    expect(mist.join.mock.calls.filter(([room]) => room === GLOBAL_ROOM_ID)).toHaveLength(1)
    expect(localStorage.getItem(pointer)).toBe(cid)
    expect(mist.storageAdd).not.toHaveBeenCalled()
  } finally {
    off()
    app.dispose()
    localStorage.clear()
    await vi.advanceTimersByTimeAsync(0)
    vi.useRealTimers()
  }
})

it('keeps the local identity and caps failed reads even when peers reconnect', async () => {
  const [local] = await identities()
  const previousMirror = JSON.stringify(local)
  localStorage.setItem(pointer, cid)
  localStorage.setItem(mirror, previousMirror)
  mist.storageGet.mockReset().mockRejectedValue(new Error('No reachable peers'))
  mist.storageAdd.mockClear()
  vi.useFakeTimers()
  const app = await createRuntime()
  try {
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mist.storageGet).toHaveBeenCalledExactlyOnceWith(cid)
    connectPeer('catalog-peer')
    await vi.advanceTimersByTimeAsync(4_999)
    mist.listener?.(EVENT_PEER_DISCONNECTED, 'catalog-peer', null, GLOBAL_ROOM_ID)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mist.storageGet).toHaveBeenCalledExactlyOnceWith(cid)

    connectPeer('new-catalog-peer')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(mist.storageGet).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(9_999)
    expect(mist.storageGet).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(mist.storageGet).toHaveBeenCalledTimes(3)
    connectPeer('another-catalog-peer')
    await vi.advanceTimersByTimeAsync(120_000)

    expect(mist.storageGet.mock.calls).toEqual([[cid], [cid], [cid]])
    expect(app.getSelf().id).toBe(local.did)
    expect(localStorage.getItem(mirror)).toBe(previousMirror)
    expect(localStorage.getItem(pointer)).toBe(cid)
    expect(mist.storageAdd).not.toHaveBeenCalled()
  } finally {
    app.dispose()
    localStorage.clear()
    await vi.advanceTimersByTimeAsync(0)
    vi.useRealTimers()
  }
})

it('does not retry shared storage when the room cannot connect', async () => {
  localStorage.setItem(pointer, cid)
  mist.storageGet.mockReset().mockRejectedValue(new Error('No reachable peers'))
  mist.join.mockImplementation(async room => {
    if (room === GLOBAL_ROOM_ID) throw new Error('Public relay connection failed')
    mist.rooms.add(room)
  })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.useFakeTimers()
  const app = await createRuntime()
  try {
    await vi.advanceTimersByTimeAsync(60_000)
    expect(app.getNetwork()).toEqual({ status: 'offline', peers: 0 })
    expect(app.getSelf().id).toBe(app.identity.did)
    expect(localStorage.getItem(mirror)).toBe(JSON.stringify(app.identity))
    expect(localStorage.getItem(pointer)).toBe(cid)
    expect(mist.storageGet).toHaveBeenCalledExactlyOnceWith(cid)
  } finally {
    app.dispose()
    mist.join.mockReset().mockImplementation(async room => { mist.rooms.add(room) })
    localStorage.clear()
    await vi.advanceTimersByTimeAsync(0)
    vi.useRealTimers()
    warn.mockRestore()
  }
})

it('discards an identity whose storage response arrives after disposal', async () => {
  const [saved, local] = await identities()
  localStorage.setItem(pointer, cid)
  localStorage.setItem(mirror, JSON.stringify(local))
  let resolveRead!: (bytes: Uint8Array) => void
  const read = new Promise<Uint8Array>(resolve => { resolveRead = resolve })
  mist.storageGet.mockReset().mockReturnValue(read)
  const app = await createRuntime()
  try {
    await vi.waitFor(() => expect(mist.storageGet).toHaveBeenCalledExactlyOnceWith(cid))
    app.dispose()
    resolveRead(identityBytes(saved))
    await vi.waitFor(() => expect(mist.rooms.has(GLOBAL_ROOM_ID)).toBe(false))
    expect(app.identity.did).toBe(local.did)
    expect(localStorage.getItem(mirror)).toBe(JSON.stringify(local))
  } finally {
    localStorage.clear()
  }
})

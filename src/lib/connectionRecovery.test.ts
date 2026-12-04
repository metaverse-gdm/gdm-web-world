import { publishSharedProfile } from '@tik-choco/mistseed/profile'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { APP_ID, GLOBAL_ROOM_ID } from '../config'
import { identities } from '../test/fixtures'
import { createRecordStore } from './catalogStore'
import { createCatalogAdapter } from './vault/catalogAdapter'
import type { CatalogRecord } from './wires'

const mist = vi.hoisted(() => ({
  create: vi.fn(), init: vi.fn<() => Promise<void>>(), join: vi.fn<(room: string) => Promise<void>>(),
  leave: vi.fn(), storageGet: vi.fn(), joined: new Set<string>(),
  event: undefined as ((type: number, from: string, payload: unknown, room: string) => void) | undefined,
}))
vi.mock('@tik-choco/mistlib-web', () => ({
  MistNode: class {
    constructor(id: string, config: unknown) { mist.create(id, config) }
    init = mist.init
    joinRoomAsync = mist.join
    leaveRoom = mist.leave
    onEvent(cb: typeof mist.event) { mist.event = cb }
    isRoomJoined(room: string) { return mist.joined.has(room) }
    sendMessage = vi.fn()
  },
  DELIVERY_RELIABLE: 0, EVENT_RAW: 0, EVENT_PEER_CONNECTED: 2, EVENT_PEER_DISCONNECTED: 3,
  EVENT_ALL_CONNECTIONS_LOST: 9, EVENT_ROOM_JOINED: 10, EVENT_ROOM_JOIN_FAILED: 11, EVENT_ROOM_LEFT: 12,
  storage_add: vi.fn(), storage_get: mist.storageGet, storage_add_pinned: vi.fn(),
  storage_kv_get: vi.fn(), storage_kv_set: vi.fn(),
}))

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const publicRelayUnavailable = new Error('Public relay unavailable after localhost fallback')
const noReachablePeers = new Error('No reachable peers')

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  localStorage.clear()
  mist.joined.clear()
  mist.event = undefined
  mist.init.mockReset().mockResolvedValue(undefined)
  mist.join.mockReset().mockImplementation(async room => { mist.joined.add(room) })
  mist.leave.mockImplementation((room: string) => { mist.joined.delete(room) })
  mist.storageGet.mockReset().mockRejectedValue(noReachablePeers)
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function openNetwork() {
  const { createNetwork } = await import('./network')
  const [identity] = await identities()
  const changed = vi.fn()
  return { changed, network: createNetwork({ identity, changed, snapshot: () => [], has: () => false,
    receive: vi.fn(), receiveConfig: vi.fn(), broadcastConfig: vi.fn(), receivePresence: vi.fn(),
    announcePresence: vi.fn(), peerDisconnected: vi.fn() }) }
}

it('joins once when only a public relay is available, even if there are no catalog peers', async () => {
  // The adapter reports a successful join after the relay fallback.
  const { network, changed } = await openNetwork()
  const { EVENT_ALL_CONNECTIONS_LOST } = await import('./mistClient')
  try {
    network.start()
    await advance(0)
    expect(mist.create).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      signaling: expect.objectContaining({ mode: 'nostr_auto' }),
    })
    expect(changed).toHaveBeenLastCalledWith({ status: 'joined', peers: 0 })
    window.dispatchEvent(new Event('online'))
    mist.event?.(EVENT_ALL_CONNECTIONS_LOST, '', null, GLOBAL_ROOM_ID)
    await advance(180_000)
    expect(mist.join).toHaveBeenCalledExactlyOnceWith(GLOBAL_ROOM_ID)
  } finally { network.dispose() }
})

it('caps failed room joins after public signaling fails and coalesces join failure events', async () => {
  const { network, changed } = await openNetwork()
  const { EVENT_ROOM_JOIN_FAILED, EVENT_ROOM_LEFT } = await import('./mistClient')
  mist.join.mockImplementation(async room => {
    mist.event?.(EVENT_ROOM_JOIN_FAILED, '', null, room)
    mist.event?.(EVENT_ROOM_LEFT, '', null, room)
    throw publicRelayUnavailable
  })
  try {
    network.start()
    await advance(0)
    for (const [index, delay] of [5_000, 10_000, 20_000, 40_000].entries()) {
      for (let burst = 0; burst < 5; burst++) {
        window.dispatchEvent(new Event('online'))
        mist.event?.(EVENT_ROOM_JOIN_FAILED, '', null, GLOBAL_ROOM_ID)
        network.start()
      }
      await advance(delay - 1)
      expect(mist.join).toHaveBeenCalledTimes(index + 1)
      await advance(1)
      expect(mist.join).toHaveBeenCalledTimes(index + 2)
    }
    expect(changed).toHaveBeenLastCalledWith({ status: 'offline', peers: 0, retryExhausted: true })
    window.dispatchEvent(new Event('online'))
    await advance(180_000)
    expect(mist.join).toHaveBeenCalledTimes(5)
    network.retry()
    await advance(0)
    expect(mist.join).toHaveBeenCalledTimes(6)
  } finally { network.dispose() }
  await advance(180_000)
  expect(mist.join).toHaveBeenCalledTimes(6)
})

it('does not reset the retry budget when a room briefly joins before dropping again', async () => {
  const { network, changed } = await openNetwork()
  const { EVENT_ROOM_LEFT } = await import('./mistClient')
  const dropRoom = () => {
    mist.joined.delete(GLOBAL_ROOM_ID)
    mist.event?.(EVENT_ROOM_LEFT, '', null, GLOBAL_ROOM_ID)
  }
  try {
    network.start()
    await advance(0)
    for (const [index, delay] of [5_000, 10_000, 20_000, 40_000].entries()) {
      expect(changed).toHaveBeenLastCalledWith({ status: 'joined', peers: 0 })
      dropRoom()
      await advance(delay - 1)
      expect(mist.join).toHaveBeenCalledTimes(index + 1)
      await advance(1)
    }
    dropRoom()
    await advance(180_000)
    expect(mist.join).toHaveBeenCalledTimes(5)
    expect(changed).toHaveBeenLastCalledWith({ status: 'offline', peers: 0, retryExhausted: true })
  } finally { network.dispose() }
})

it('keeps a single initialization budget when room and storage callers fail together', async () => {
  const { network } = await openNetwork()
  const { getBlob } = await import('./mistClient')
  mist.init.mockRejectedValue(publicRelayUnavailable)
  try {
    network.start()
    for (const [index, delay] of [5_000, 10_000, 20_000, 40_000].entries()) {
      await Promise.allSettled([getBlob('a'), getBlob('b')])
      await advance(delay - 1)
      await expect(getBlob('c')).rejects.toThrow()
      expect(mist.init).toHaveBeenCalledTimes(index + 1)
      await advance(1)
    }
    await advance(180_000)
    await expect(getBlob('d')).rejects.toThrow()
    expect(mist.init).toHaveBeenCalledTimes(5)
    expect(mist.join).not.toHaveBeenCalled()
    expect(mist.storageGet).not.toHaveBeenCalled()
  } finally { network.dispose() }
})

it('ignores a superseded room while the shared node is still initializing', async () => {
  const { createMistNode } = await import('./mistClient')
  let ready!: () => void
  mist.init.mockImplementation(() => new Promise(resolve => { ready = resolve }))
  const node = createMistNode()
  const old = node.joinRoomAsync('old-room')
  const canceled = expect(old).rejects.toMatchObject({ name: 'AbortError' })
  const next = node.joinRoomAsync('new-room')
  ready()
  try {
    await canceled
    await next
    expect(mist.join).toHaveBeenCalledExactlyOnceWith('new-room')
  } finally { node.leaveRoom() }
})

it('backs off a missing profile at most twice despite repeated peer and pointer events', async () => {
  const { createSharedProfiles } = await import('./identity/sharedProfiles')
  publishSharedProfile('profile', { app: APP_ID })
  const profiles = createSharedProfiles(() => 'local-person', vi.fn())
  const calls = () => mist.storageGet.mock.calls.map(([cid]) => cid)
  function signalPeers() {
    for (let burst = 0; burst < 5; burst++) {
      profiles.setPeerAvailable(true)
      publishSharedProfile('profile', { app: APP_ID })
    }
  }
  try {
    await profiles.ready
    await advance(60_000)
    expect(calls()).toEqual(['profile'])
    signalPeers()
    await advance(4_999)
    profiles.setPeerAvailable(false)
    await advance(60_000)
    expect(calls()).toEqual(['profile'])
    signalPeers()
    await advance(4_999)
    expect(calls()).toEqual(['profile'])
    await advance(1)
    expect(calls()).toEqual(['profile', 'profile'])
    signalPeers()
    await advance(9_999)
    expect(calls()).toEqual(['profile', 'profile'])
    await advance(1)
    signalPeers()
    await advance(180_000)
    expect(calls()).toEqual(['profile', 'profile', 'profile'])
    publishSharedProfile('new-profile', { app: APP_ID })
    await profiles.settled()
    expect(calls().at(-1)).toBe('new-profile')
    await advance(4_999)
    publishSharedProfile('replacement-profile', { app: APP_ID })
    await profiles.settled()
    await advance(1)
    expect(calls().slice(3)).toEqual(['new-profile', 'replacement-profile'])
  } finally { profiles.dispose() }
  await advance(180_000)
  expect(calls()).toHaveLength(5)
})

it.each(['public relay succeeds without a provider', 'public relay fails'])(
  'bounds vault room joins when the %s and cancels them when the room changes', async outcome => {
    const { createSharedVault } = await import('./vault/controllers')
    const [identity] = await identities()
    const joinedAt: number[] = []
    mist.join.mockImplementation(async room => {
      joinedAt.push(Date.now())
      if (outcome === 'public relay fails') throw publicRelayUnavailable
      mist.joined.add(room)
    })
    const vault = createSharedVault({
      identity, adapter: createCatalogAdapter(createRecordStore<CatalogRecord>()),
      isWriter: () => false, isAdmin: () => true, selfId: () => identity.did, send: vi.fn(),
    })
    try {
      await vi.waitFor(() => expect(mist.join).toHaveBeenCalledOnce(), { interval: 1 })
      for (const [index, delay] of [5_000, 10_000, 20_000, 40_000].entries()) {
        await advance(joinedAt[index] + delay - Date.now() - 1)
        expect(mist.join).toHaveBeenCalledTimes(index + 1)
        await advance(1)
        expect(mist.join).toHaveBeenCalledTimes(index + 2)
      }
      for (let burst = 0; burst < 5; burst++) window.dispatchEvent(new Event('online'))
      await advance(180_000)
      expect(mist.join).toHaveBeenCalledTimes(5)

      expect(vault.panel.configure('custom', 'next-escrow-room')).toBe(true)
      await vi.waitFor(() => expect(mist.join).toHaveBeenLastCalledWith('next-escrow-room'), { interval: 1 })
      expect(mist.join).toHaveBeenCalledTimes(6)
      expect(vault.panel.configure('off')).toBe(true)
      await advance(180_000)
      expect(mist.join).toHaveBeenCalledTimes(6)
    } finally { vault.dispose() }
  },
)

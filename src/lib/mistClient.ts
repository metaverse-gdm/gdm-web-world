// A single MistNode owns the engine callback. Catalog, vault and pairing rooms
// share it via fan-out and explicit room leases.
import { withTimeout } from '@tik-choco/mistseed/avatar/core'
import {
  MistNode, DELIVERY_RELIABLE, EVENT_RAW, EVENT_PEER_CONNECTED, EVENT_PEER_DISCONNECTED,
  EVENT_ALL_CONNECTIONS_LOST, EVENT_ROOM_JOINED, EVENT_ROOM_LEFT, EVENT_ROOM_JOIN_FAILED,
  storage_add, storage_get, storage_add_pinned, storage_is_pinned, storage_kv_get, storage_kv_set,
} from '@tik-choco/mistlib-web'
import type { MistNodeLike } from '@tik-choco/mistvault'
import type { SharedStorageBackend } from '../crypto/didIdentity'
import type { Replica } from './mirror'
import { mistSignalingConfig } from './mistSignaling'
import { createConnectionBudget } from './reconnect'

export {
  DELIVERY_RELIABLE, EVENT_RAW, EVENT_PEER_CONNECTED, EVENT_PEER_DISCONNECTED,
  EVENT_ALL_CONNECTIONS_LOST, EVENT_ROOM_JOINED, EVENT_ROOM_LEFT, EVENT_ROOM_JOIN_FAILED,
}
export const localNodeId = () => nodeId ??= crypto.randomUUID()
let nodeId: string | undefined
/** Only for tools that need a fixed ordering. Call before the node is created. */
export function setLocalNodeId(id: string) { nodeId = id }
let initializing: Promise<MistNode> | undefined
const initializationBudget = createConnectionBudget()
type EventListener = (type: number, from: string, payload: unknown, roomId: string) => void
const listeners = new Set<EventListener>()

export function getNode(): Promise<MistNode> {
  if (initializing) return initializing
  if (!initializationBudget.take()) return Promise.reject(new Error('Mist initialization retry is unavailable'))
  return initializing = (async () => {
    const node = new MistNode(localNodeId(), mistSignalingConfig())
    await node.init()
    node.onEvent((type, from, payload, roomId) => {
      const peers = rooms.get(roomId)?.peers
      if (type === EVENT_PEER_CONNECTED && from && from !== localNodeId()) peers?.add(from)
      else if (type === EVENT_PEER_DISCONNECTED) peers?.delete(from)
      else if (type === EVENT_ALL_CONNECTIONS_LOST || type === EVENT_ROOM_LEFT || type === EVENT_ROOM_JOIN_FAILED) peers?.clear()
      for (const listener of listeners) {
        try { listener(type, from, payload, roomId) }
        catch (error) { console.warn('mist event listener', error) }
      }
    })
    return node
  })().catch(error => { initializationBudget.finished(); initializing = undefined; throw error })
}
export function retryNodeInitialization() {
  if (initializationBudget.exhausted()) initializationBudget.reset()
}
export function subscribeEvent(listener: EventListener) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

type Lease = { refs: number; ready: Promise<MistNode>; peers: Set<string> }
const rooms = new Map<string, Lease>()
export function acquireRoom(roomId: string) {
  let lease = rooms.get(roomId)
  if (!lease) {
    const entry: Lease = { refs: 0, peers: new Set(), ready: getNode().then(async node => {
      if (!entry.refs) throw new DOMException('Room lease released', 'AbortError')
      if (!node.isRoomJoined(roomId)) await node.joinRoomAsync(roomId)
      return node
    }) }
    lease = entry
    rooms.set(roomId, lease)
  }
  const held = lease
  held.refs++
  let released = false
  return {
    ready: held.ready,
    peers: () => [...held.peers],
    release() {
      if (released) return
      released = true
      held.refs--
      const leave = (node?: MistNode) => {
        if (held.refs || rooms.get(roomId) !== held) return
        rooms.delete(roomId)
        if (node?.isRoomJoined(roomId)) node.leaveRoom(roomId)
      }
      void held.ready.then(leave, () => leave()).catch(error => console.warn('mist leave', error))
    },
  }
}

export function createMistNode(): MistNodeLike & Required<Pick<MistNodeLike, 'joinRoomAsync'>> {
  let lease: ReturnType<typeof acquireRoom> | undefined
  let unsubscribe: (() => void) | undefined
  let currentRoom: string | undefined
  let node: MistNode | undefined
  let handler: Parameters<MistNodeLike['onEvent']>[0]
  async function join(roomId: string) {
    stop()
    currentRoom = roomId
    unsubscribe = subscribeEvent((type, from, payload, room) => {
      if (room === currentRoom) handler?.(type, from, payload, room)
    })
    const acquired = acquireRoom(roomId)
    lease = acquired
    try {
      const next = await acquired.ready
      if (lease === acquired) node = next
    } catch (error) {
      if (lease === acquired) stop()
      throw error
    }
  }
  function stop(roomId?: string) {
    if (roomId !== undefined && roomId !== currentRoom) return
    unsubscribe?.()
    unsubscribe = undefined
    lease?.release()
    lease = undefined
    currentRoom = undefined
    node = undefined
  }
  return {
    async init() { await getNode() },
    onEvent(cb) { handler = cb },
    joinRoom(roomId) { void join(roomId).catch(error => console.warn('mist join', error)) },
    joinRoomAsync: join,
    leaveRoom: stop,
    sendMessage(to, data, delivery = DELIVERY_RELIABLE, room = currentRoom) {
      const acquired = lease
      if (!acquired || room === undefined || room !== currentRoom) return
      if (node) {
        try { node.sendMessage(to, data, delivery, room) }
        catch (error) { console.warn('mist send', error) }
      } else {
        // mistai starts sending before the asynchronous join finishes.
        void acquired.ready.then(ready => {
          if (lease === acquired) ready.sendMessage(to, data, delivery, room)
        }).catch(error => console.warn('mist send', error))
      }
    },
  }
}

export const createVaultRoomHandle = createMistNode

export async function addBlob(name: string, bytes: Uint8Array) {
  await getNode()
  return storage_add(name, bytes)
}
export async function getBlob(cid: string) {
  await getNode()
  return storage_get(cid)
}
export async function pinBlob(name: string, bytes: Uint8Array) {
  await getNode()
  return storage_add_pinned(name, bytes)
}

/** Pinned blobs were saved by this browser's own uploads. */
export async function isPinnedBlob(cid: string) {
  await getNode()
  return storage_is_pinned(cid)
}

const IDENTITY_FETCH_TIMEOUT_MS = 10_000
const IDENTITY_RETRY_DELAYS_MS = [5_000, 10_000]

export function createIdentityRecovery(restore: (backend: SharedStorageBackend, signal: AbortSignal) => Promise<void>) {
  const controller = new AbortController()
  let attempts = 0
  let running = false
  let complete = false
  let peerAvailable = false
  let retry: ReturnType<typeof setTimeout> | undefined
  const backend: SharedStorageBackend = {
    store: bytes => withTimeout(addBlob('tc-shared-did-identity.json', bytes), IDENTITY_FETCH_TIMEOUT_MS),
    retrieve: cid => withTimeout(getBlob(cid), IDENTITY_FETCH_TIMEOUT_MS),
  }
  function schedule() {
    const delay = IDENTITY_RETRY_DELAYS_MS[attempts - 1]
    if (controller.signal.aborted || complete || running || !peerAvailable || retry !== undefined || delay === undefined) return
    retry = setTimeout(() => { retry = undefined; void attempt() }, delay)
  }
  async function attempt() {
    running = true
    attempts++
    try {
      await restore(backend, controller.signal)
      complete = true
    } catch {
      // The app can keep using its locally saved identity.
    } finally {
      running = false
      schedule()
    }
  }
  return {
    start() { if (!attempts && !controller.signal.aborted) void attempt() },
    setPeerAvailable(available: boolean) {
      peerAvailable = available
      if (available) schedule()
      else { clearTimeout(retry); retry = undefined }
    },
    dispose() {
      controller.abort()
      clearTimeout(retry)
    },
  }
}

export function opfsReplica(key: string): Replica {
  return {
    async read() {
      await getNode()
      const bytes = await storage_kv_get(key)
      return bytes ? new TextDecoder('utf-8', { fatal: true }).decode(bytes) : null
    },
    async write(value) {
      await getNode()
      await storage_kv_set(key, new TextEncoder().encode(value))
    },
  }
}

export const catalogReplica = opfsReplica('gdm-world:catalog:v1')

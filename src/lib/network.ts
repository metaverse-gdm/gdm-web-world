import { GLOBAL_ROOM_ID } from '../config'
import { PROFILE_ENVELOPE_MAX_BYTES } from '@tik-choco/mistseed/profile'
import type { DidIdentity } from '../crypto/didIdentity'
import {
  acquireRoom, DELIVERY_RELIABLE, EVENT_ALL_CONNECTIONS_LOST, EVENT_PEER_CONNECTED,
  EVENT_PEER_DISCONNECTED, EVENT_RAW, EVENT_ROOM_JOIN_FAILED, EVENT_ROOM_LEFT,
  localNodeId, retryNodeInitialization, subscribeEvent,
} from './mistClient'
import { createCatchUp } from './catchUp'
import { RECONNECT_DELAYS_MS } from './reconnect'
import { createHistorySync, decodeFrame, encodeFrame } from './sync'
import { isObject, isRecord, LIMITS, readWire } from './wires'
import type { AvatarRightsWire, PresenceWire, Verified, VerifiedRecord } from './wires'

export type NetworkView = { status: 'joining' | 'joined' | 'offline'; peers: number; retryExhausted?: true
  /** The history that connected peers announced has arrived. Absent while it may still be on its way. */
  caughtUp?: true
}
const STABLE_JOIN_MS = 60_000
type ConfigWire = Extract<Verified, { type: 'gdmw:vault-config' }>
type Options = {
  identity: DidIdentity
  snapshot: () => readonly VerifiedRecord[]
  has: (key: string) => boolean
  receive: (records: readonly VerifiedRecord[], live: boolean) => void
  receiveConfig: (wire: ConfigWire) => void
  broadcastConfig: (to: string | null) => void
  receivePresence: (from: string, wire: PresenceWire) => void
  announcePresence: (to: string) => void
  peerDisconnected: (from: string) => void
  profileSnapshot?: () => readonly string[]
  receiveProfile?: (raw: Uint8Array) => void
  receiveAvatar?: (raw: Uint8Array, room: string, from: string, self: string) => void
  receiveAvatarRights?: (from: string, wire: AvatarRightsWire) => void
  announceAvatar?: (to: string) => void
  changed: (view: NetworkView) => void
}

export function createNetwork(options: Options) {
  const peers = new Set<string>()
  const peerTimers = new Map<string, ReturnType<typeof setTimeout>>()
  let lease: ReturnType<typeof acquireRoom> | undefined
  let node: Awaited<NonNullable<typeof lease>['ready']> | undefined
  let status: NetworkView['status'] = 'offline'
  let retry: ReturnType<typeof setTimeout> | undefined
  let retries = 0
  let joinedAt: number | undefined
  let started = false
  let stopped = false
  const exhausted = () => !stopped && status === 'offline' && retry === undefined && retries >= RECONNECT_DELAYS_MS.length
  const changed = () => options.changed({ status, peers: peers.size, ...(exhausted() && { retryExhausted: true }),
    ...(status === 'joined' && peers.size > 0 && catchUp.get() && { caughtUp: true }) })
  const catchUp = createCatchUp({ has: options.has, changed: () => changed() })
  const isPeer = (id: string) => peers.has(id)
  const report = (error: unknown) => console.warn('gdm-world peer sync', error)

  function send(to: string | null, wire: Verified) {
    if (!node || status !== 'joined') return
    try {
      const bytes = encodeFrame(wire)
      if (bytes.byteLength <= LIMITS.wireBytes) node.sendMessage(to, bytes, DELIVERY_RELIABLE, GLOBAL_ROOM_ID)
    } catch (error) { report(error) }
  }
  // v2 profiles travel as their original standalone envelopes. Old v1 peers
  // ignore these frames without losing any legacy history batch.
  function sendProfile(to: string | null, raw: string) {
    if (!node || status !== 'joined') return
    try {
      const bytes = new TextEncoder().encode(raw)
      if (bytes.byteLength <= PROFILE_ENVELOPE_MAX_BYTES) node.sendMessage(to, bytes, DELIVERY_RELIABLE, GLOBAL_ROOM_ID)
    } catch (error) { report(error) }
  }
  const sync = createHistorySync({ ...options, get identity() { return options.identity }, send, isPeer,
    digest: catchUp.digest, received: catchUp.received })
  function announce(to: string | null) {
    if (status !== 'joined' || (to === null ? !peers.size : !isPeer(to))) return
    void sync.announce(to).catch(report)
    options.broadcastConfig(to)
    for (const raw of options.profileSnapshot?.() ?? []) sendProfile(to, raw)
  }
  function addPeer(peer: string) {
    if (peers.has(peer)) return false
    peers.add(peer)
    catchUp.connected(peer)
    peerTimers.set(peer, setTimeout(() => {
      peerTimers.delete(peer)
      announce(peer)
      if (status === 'joined' && isPeer(peer)) { options.announcePresence(peer); options.announceAvatar?.(peer) }
    }, 200))
    return true
  }
  function connect() {
    if (lease || stopped) return
    status = 'joining'
    const held = acquireRoom(GLOBAL_ROOM_ID)
    lease = held
    changed()
    void held.ready.then(ready => {
      if (lease !== held) return
      if (!ready.isRoomJoined(GLOBAL_ROOM_ID)) { disconnect(); return }
      node = ready
      for (const peer of held.peers()) addPeer(peer)
      status = 'joined'
      joinedAt = Date.now()
      changed()
      announce(null)
      for (const peer of peers) if (!peerTimers.has(peer)) options.announceAvatar?.(peer)
    }).catch(error => {
      if (lease !== held) return
      report(error)
      disconnect()
    })
  }
  function disconnect() {
    const held = lease
    lease = undefined
    held?.release()
    node = undefined
    for (const timer of peerTimers.values()) clearTimeout(timer)
    peerTimers.clear()
    for (const peer of peers) options.peerDisconnected(peer)
    peers.clear()
    catchUp.reset()
    status = 'offline'
    if (joinedAt !== undefined && Date.now() - joinedAt >= STABLE_JOIN_MS) retries = 0
    joinedAt = undefined
    const delay = RECONNECT_DELAYS_MS[retries]
    if (!stopped && retry === undefined && delay !== undefined) {
      retry = setTimeout(() => {
        retry = undefined
        retries++
        connect()
      }, delay)
    }
    changed()
  }
  const off = subscribeEvent((type, from, payload, room) => {
    if (!lease || room !== GLOBAL_ROOM_ID || from === localNodeId() && type === EVENT_RAW) return
    if (type === EVENT_PEER_CONNECTED && from && from !== localNodeId()) {
      if (addPeer(from)) changed()
    } else if (type === EVENT_PEER_DISCONNECTED) {
      if (peers.delete(from)) {
        if (peers.size) catchUp.disconnected(from)
        else catchUp.reset()
        options.peerDisconnected(from)
        changed()
      }
      clearTimeout(peerTimers.get(from))
      peerTimers.delete(from)
    } else if (type === EVENT_ALL_CONNECTIONS_LOST) {
      for (const peer of peers) options.peerDisconnected(peer)
      for (const timer of peerTimers.values()) clearTimeout(timer)
      peerTimers.clear()
      peers.clear()
      catchUp.reset()
      changed()
    } else if (type === EVENT_ROOM_LEFT || type === EVENT_ROOM_JOIN_FAILED) {
      disconnect()
    } else if (type === EVENT_RAW) {
      const decoded = decodeFrame(payload)
      if (isObject(decoded) && decoded.type === 'tc:avatar') {
        if (status === 'joined' && isPeer(from) && (payload instanceof Uint8Array || payload instanceof ArrayBuffer)) {
          const bytes = new Uint8Array(payload)
          if (bytes.byteLength <= PROFILE_ENVELOPE_MAX_BYTES) options.receiveAvatar?.(bytes, room, from, localNodeId())
        }
        return
      }
      if (isObject(decoded) && decoded.type === 'tc:profile') {
        // Verify the original UTF-8 bytes (strict JSON, including duplicate keys).
        if (payload instanceof Uint8Array || payload instanceof ArrayBuffer) {
          const bytes = new Uint8Array(payload)
          if (bytes.byteLength <= PROFILE_ENVELOPE_MAX_BYTES) options.receiveProfile?.(bytes)
        }
        return
      }
      const wire = readWire(decoded)
      if (!wire) return
      if (isRecord(wire)) {
        options.receive([wire], true)
        catchUp.received([wire.signature])
      }
      else if (wire.type === 'gdmw:vault-config') options.receiveConfig(wire)
      else if (wire.type === 'gdmw:presence') {
        if (status === 'joined' && isPeer(from)) options.receivePresence(from, wire)
      } else if (wire.type === 'gdmw:avatar-rights') {
        if (status === 'joined' && isPeer(from) && wire.peerId === from) options.receiveAvatarRights?.(from, wire)
      } else if (isPeer(from)) void sync.handle(from, wire).catch(report)
    }
  })
  const periodic = setInterval(() => announce(null), 30_000)
  return {
    start() {
      if (started) return
      started = true
      connect()
    },
    retry() {
      if (stopped) return
      if (status === 'joined' && !peers.size) {
        retries = 0
        disconnect()
      } else if (exhausted()) {
        retries = 0
        retryNodeInitialization()
        connect()
      }
    },
    send,
    sendProfile,
    isPeer,
    avatarPeers: () => status === 'joined' ? [...peers].filter(peer => !peerTimers.has(peer)) : [],
    isWriter: () => status === 'joined' && [...peers].every(id => localNodeId() < id),
    dispose() {
      stopped = true
      off()
      clearInterval(periodic)
      clearTimeout(retry)
      retry = undefined
      disconnect()
    },
  }
}

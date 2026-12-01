import { PRESENCE_TTL_MS } from './wires'
import type { PresenceActivity, PresencePayload } from './wires'
import type { MemberStatus } from './status'

export { PRESENCE_TTL_MS }
export const PRESENCE_HEARTBEAT_MS = 20_000
export const PRESENCE_DISCONNECT_GRACE_MS = 15_000
export const PRESENCE_PLAY_LIMIT_MS = 60 * 60_000

export type ActivityState = { activity: PresenceActivity; since: number; projectId?: string }
export type Presence = ActivityState & { lastSeen: number; nodes: ReadonlySet<string> }
type NodePresence = ActivityState & { sentAt: number; lastSeen: number; expiresAt: number; disconnected: boolean }

/** In-memory only. Keep a heartbeat per node so a second device can outlive a disconnect. */
export function createPresenceStore(isMember: (did: string) => boolean) {
  const people = new Map<string, Map<string, NodePresence>>()
  const nodeToDid = new Map<string, string>()

  function remove(did: string, node: string) {
    const nodes = people.get(did)
    nodes?.delete(node)
    if (!nodes?.size) people.delete(did)
    if (nodeToDid.get(node) === did) nodeToDid.delete(node)
  }

  function prune(now: number) {
    let changed = false
    for (const [did, nodes] of people) for (const [node, entry] of nodes) {
      if (!isMember(did) || entry.expiresAt <= now) { remove(did, node); changed = true }
    }
    return changed
  }

  function receive(did: string, node: string, payload: PresencePayload, now: number) {
    if (!node || !isMember(did) || payload.sentAt <= now - PRESENCE_TTL_MS) return false
    const previousDid = nodeToDid.get(node)
    const previous = previousDid === did ? people.get(did)?.get(node) : undefined
    // A delayed or duplicate heartbeat must not extend an entry or undo a newer activity.
    if (previous && payload.sentAt <= previous.sentAt) return false
    if (previousDid && previousDid !== did) remove(previousDid, node)
    const activity = payload.activity === 'playing' || payload.activity === 'developing' ? payload.activity : 'online'
    const nodes = people.get(did) ?? new Map<string, NodePresence>()
    nodes.set(node, { activity, since: payload.since, projectId: activity === 'online' ? undefined : payload.projectId,
      sentAt: payload.sentAt, lastSeen: now, expiresAt: now + PRESENCE_TTL_MS, disconnected: false })
    people.set(did, nodes)
    nodeToDid.set(node, did)
    return true
  }

  function disconnect(node: string, now: number) {
    const did = nodeToDid.get(node)
    const entry = did && people.get(did)?.get(node)
    if (!entry || entry.disconnected) return false
    entry.disconnected = true
    entry.expiresAt = Math.min(entry.expiresAt, now + PRESENCE_DISCONNECT_GRACE_MS)
    return true
  }

  function get(did: string, now: number): Presence | undefined {
    if (!isMember(did)) return undefined
    const entries = [...(people.get(did) ?? [])].filter(([, entry]) => entry.expiresAt > now)
    if (!entries.length) return undefined
    const latest = entries.reduce((a, b) => b[1].sentAt > a[1].sentAt ? b : a)[1]
    return { activity: latest.activity, since: latest.since, projectId: latest.projectId,
      lastSeen: Math.max(...entries.map(([, entry]) => entry.lastSeen)),
      nodes: new Set(entries.filter(([, entry]) => !entry.disconnected).map(([node]) => node)) }
  }

  return {
    receive, disconnect, get, prune,
    onlineMembers: (now: number) => [...people.keys()].filter(did => get(did, now)),
    nextExpiry() {
      let next = Infinity
      for (const nodes of people.values()) for (const entry of nodes.values()) next = Math.min(next, entry.expiresAt)
      return next
    },
  }
}

/** Editing takes precedence while a form is open; play survives until return or timeout. */
export function createLocalActivity(now: number) {
  let state: ActivityState = { activity: 'online', since: now }
  let playing: { projectId: string; since: number; hidden: boolean } | undefined
  const edits = new Map<symbol, { projectId?: string; since: number }>()

  function current(now: number): ActivityState {
    if (playing && playing.since + PRESENCE_PLAY_LIMIT_MS <= now) playing = undefined
    const edit = [...edits.values()].at(-1)
    const activity = edit ? 'developing' : playing ? 'playing' : 'online'
    const projectId = edit ? edit.projectId : playing?.projectId
    if (state.activity !== activity || state.projectId !== projectId) {
      state = { activity, since: edit?.since ?? playing?.since ?? now, projectId }
    }
    return state
  }

  return {
    current,
    setPlaying(projectId: string, now: number) { playing = { projectId, since: now, hidden: false }; return current(now) },
    startDeveloping(projectId: string | undefined, now: number) {
      const token = Symbol()
      edits.set(token, { projectId, since: now })
      return token
    },
    stopDeveloping(token: symbol) { edits.delete(token) },
    visibilityChanged(hidden: boolean) {
      if (!playing) return
      if (hidden) playing.hidden = true
      else if (playing.hidden) playing = undefined
    },
    nextExpiry: () => playing ? playing.since + PRESENCE_PLAY_LIMIT_MS : Infinity,
  }
}

/** Manual status wins over automatic presence; ordinary online retains the derived activity. */
export function activityStatus(manual: MemberStatus | undefined, presence: ActivityState | undefined): MemberStatus | undefined {
  return manual ?? (presence && presence.activity !== 'online' ? { preset: presence.activity, setAt: presence.since } : undefined)
}

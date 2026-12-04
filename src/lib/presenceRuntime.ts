import type { DidIdentity } from '../crypto/didIdentity'
import { createLocalActivity, createPresenceStore, PRESENCE_HEARTBEAT_MS } from './presence'
import type { Presence } from './presence'
import { makeWire, personId, validId } from './wires'
import type { PresenceWire } from './wires'

/** Bridges the transient store to the signed transport and browser lifecycle. */
export function createPresenceRuntime(options: {
  identity: DidIdentity; selfId: () => string; isMember: (did: string) => boolean
  joined: () => boolean; send: (to: string | null, wire: PresenceWire) => void; changed: () => void
}) {
  const store = createPresenceStore(options.isMember)
  let selfId = options.selfId()
  let local = createLocalActivity(Date.now())
  let state = local.current(Date.now())
  let eligible = false
  let disposed = false
  let lastSentAt = 0
  let expiryTimer: ReturnType<typeof setTimeout> | undefined

  function schedule() {
    clearTimeout(expiryTimer)
    if (disposed) return
    const next = Math.min(store.nextExpiry(), local.nextExpiry())
    if (Number.isFinite(next)) expiryTimer = setTimeout(refresh, Math.max(0, next - Date.now()))
  }
  async function send(to: string | null) {
    if (disposed || !options.joined() || !options.isMember(selfId)) return
    const author = selfId
    const activity = state
    const identity = options.identity
    const sentAt = lastSentAt = Math.max(Date.now(), lastSentAt + 1)
    try {
      const wire = await makeWire(identity, { type: 'gdmw:presence', ...activity, sentAt })
      // Pairing, approval, or activity may have changed while signing.
      if (!disposed && options.identity === identity && options.joined() && options.selfId() === author && options.isMember(author)
        && state === activity && local.current(Date.now()) === activity && personId(wire) === author) options.send(to, wire)
    } catch (error) { console.warn('gdm-world presence', error) }
  }
  function refresh(force = false) {
    if (disposed) return
    const now = Date.now()
    const id = options.selfId()
    if (id !== selfId) { selfId = id; local = createLocalActivity(now) }
    const next = local.current(now)
    const changed = next !== state
    state = next
    const approved = options.joined() && options.isMember(selfId)
    const becameEligible = approved && !eligible
    eligible = approved
    const pruned = store.prune(now)
    schedule()
    if (changed || pruned) options.changed()
    if (eligible && (force || changed || becameEligible)) void send(null)
  }
  function visibilityChanged() {
    local.visibilityChanged(document.hidden)
    refresh(true)
  }
  // Send even while hidden; visibility transitions also send immediately.
  const interval = setInterval(() => refresh(true), PRESENCE_HEARTBEAT_MS)
  document.addEventListener('visibilitychange', visibilityChanged)

  return {
    refresh,
    announce(to: string) { refresh(); void send(to) },
    receive(from: string, wire: PresenceWire) {
      const did = personId(wire)
      if (disposed || did === options.selfId()) return
      if (store.receive(did, from, wire, Date.now())) { schedule(); options.changed() }
    },
    disconnect(from: string) {
      if (!disposed && store.disconnect(from, Date.now())) { schedule(); options.changed() }
    },
    get(did: string): Presence | undefined {
      const now = Date.now()
      if (did === options.selfId()) return options.isMember(did)
        ? { ...local.current(now), lastSeen: now, nodes: new Set() } : undefined
      return store.get(did, now)
    },
    onlineMembers() {
      const id = options.selfId()
      return [...(options.isMember(id) ? [id] : []), ...store.onlineMembers(Date.now()).filter(did => did !== id)]
    },
    setPlaying(projectId: string) {
      if (!validId(projectId)) return
      local.setPlaying(projectId, Date.now())
      refresh()
    },
    startDeveloping(projectId?: string) {
      const activity = local
      const token = activity.startDeveloping(validId(projectId) ? projectId : undefined, Date.now())
      refresh()
      return () => { activity.stopDeveloping(token); refresh() }
    },
    dispose() {
      disposed = true
      clearTimeout(expiryTimer)
      clearInterval(interval)
      document.removeEventListener('visibilitychange', visibilityChanged)
    },
  }
}

import { LIMITS } from './wires'
import type { Verified } from './wires'

type Digest = Extract<Verified, { type: 'gdmw:sync-digest' }>

/**
 * Follows, on the receiving side only, whether the history announced by connected peers has arrived.
 * Nothing extra is sent: it compares the digests and records that peers exchange anyway.
 * There is deliberately no time limit. A record that never arrives, or that this version cannot read,
 * might be a response, so it keeps this device from being caught up until the page is reloaded.
 */
export function createCatchUp({ has, changed }: { has: (key: string) => boolean; changed: () => void }) {
  /** Connected peers, and whether each has finished its latest listing. Peers list their whole history again regularly. */
  const peers = new Map<string, boolean>()
  /** Announced catalog records that have not arrived. Kept across disconnections, since they are known to exist. */
  const wanted = new Set<string>()
  /** Read here but not stored, such as a request that a newer one replaced. Peers may keep announcing these. */
  const handled = new Set<string>()
  let last = false

  function update() {
    const now = peers.size > 0 && [...peers.values()].every(Boolean) && !wanted.size
    if (now === last) return
    last = now
    changed()
  }
  return {
    get: () => last,
    connected(peer: string) {
      if (!peers.has(peer)) peers.set(peer, false)
      update()
    },
    disconnected(peer: string) { peers.delete(peer); update() },
    /** Call with the announced keys this device lacks. */
    digest(peer: string, wire: Digest, missing: readonly string[]) {
      // Records can also come from the vault or this device's own copy.
      for (const key of wanted) if (has(key)) wanted.delete(key)
      if (!wire.statsDays) for (const key of missing) if (!handled.has(key)) wanted.add(key)
      // A full digest may be followed by another with keys not seen yet, also when the peer had finished an earlier listing.
      // Statistics come after the catalog's digests, so they also mark their end.
      if (peers.has(peer)) peers.set(peer, !!wire.statsDays || wire.keys.length < LIMITS.syncKeys)
      update()
    },
    /** Call once readable records have been handed to their stores. */
    received(signatures: readonly string[]) {
      for (const signature of signatures) {
        wanted.delete(signature)
        if (!has(signature)) handled.add(signature)
      }
      update()
    },
    /** All connections are gone. */
    reset() { peers.clear(); last = false },
  }
}

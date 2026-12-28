import { LIMITS } from './wires'
import type { Verified } from './wires'

/** How long to wait for a peer's first digest, or for the next requested record, before going on without it. */
export const CATCH_UP_WAIT_MS = 30_000

type Digest = Extract<Verified, { type: 'gdmw:sync-digest' }>

/**
 * Follows, on the receiving side only, whether the history announced by connected peers has arrived.
 * Nothing extra is sent: it compares the digests and records that peers exchange anyway.
 */
export function createCatchUp(changed: () => void) {
  /** Peers whose first digest is still expected. */
  const expected = new Map<string, ReturnType<typeof setTimeout>>()
  const wanted = new Set<string>()
  /** Requested but never readable here. Peers announce them again regularly, which must not start another wait. */
  const givenUp = new Set<string>()
  /** Peers that have sent only full digests, so whether more follow is unknown. */
  const partial = new Set<string>()
  let quiet: ReturnType<typeof setTimeout> | undefined
  /** Some peer has listed its whole history. */
  let listed = false
  /** Caught up once on this connection, so visitors who join later with nothing to announce do not matter. */
  let settled = false
  let last = false

  function update() {
    if (listed && !expected.size && !wanted.size) settled = true
    const now = settled && !wanted.size
    if (now === last) return
    last = now
    changed()
  }
  function heard(peer: string) {
    clearTimeout(expected.get(peer))
    expected.delete(peer)
    partial.delete(peer)
  }
  function waitForRecords() {
    clearTimeout(quiet)
    quiet = wanted.size ? setTimeout(() => {
      for (const key of wanted) givenUp.add(key)
      wanted.clear()
      update()
    }, CATCH_UP_WAIT_MS) : undefined
  }
  return {
    get: () => last,
    connected(peer: string) {
      if (settled || expected.has(peer)) return
      expected.set(peer, setTimeout(() => {
        if (partial.has(peer)) listed = true
        heard(peer)
        update()
      }, CATCH_UP_WAIT_MS))
    },
    disconnected(peer: string) { heard(peer); update() },
    /** Call before requesting `missing`, the announced keys this device lacks. */
    digest(peer: string, wire: Digest, missing: readonly string[]) {
      // Statistics follow the catalog's own digests, so they also mark its end.
      const complete = !!wire.statsDays || wire.keys.length < LIMITS.syncKeys
      const fresh = wire.statsDays ? [] : missing.filter(key => !wanted.has(key) && !givenUp.has(key))
      if (fresh.length) {
        for (const key of fresh) wanted.add(key)
        waitForRecords()
      }
      if (complete) {
        listed = true
        heard(peer)
      } else partial.add(peer)
      update()
    },
    /** Call once the records are in the catalog. */
    received(signatures: readonly string[]) {
      let progress = false
      for (const signature of signatures) progress = wanted.delete(signature) || progress
      if (progress) waitForRecords()
      update()
    },
    /** All connections are gone: what happens meanwhile is unknown until a peer lists its history again. */
    reset() {
      for (const timer of expected.values()) clearTimeout(timer)
      expected.clear()
      wanted.clear()
      givenUp.clear()
      partial.clear()
      clearTimeout(quiet)
      listed = settled = last = false
    },
  }
}

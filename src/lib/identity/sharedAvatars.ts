import { createNonceCache } from '@tik-choco/mistseed/envelope'
import { acceptAvatarMessage } from '@tik-choco/mistseed/profile'
import type { AvatarBody } from '@tik-choco/mistseed/profile'
import { parseAvatarRef } from '@tik-choco/mistseed/avatar/core'
import type { Catalog } from '../catalogStore'
import { personId } from '../wires'
import type { AvatarRightsWire } from '../wires'
import { memoryKey, readMemory, recordWithdrawal, withdrawalKey, withdrawals, writeMemory } from './vrmMemory'

export type SharedAvatar = AvatarBody & { standinVrm?: boolean; attested?: boolean; remembered?: boolean }
export type SharedAvatarBodies = ReadonlyMap<string, SharedAvatar>
type AvatarCatalog = Pick<Catalog, 'roles' | 'sharedAvatars'> & Partial<Pick<Catalog, 'avatarBlocks'>>

export function blockedVrm(blocks: ReadonlySet<string> | undefined, ref: string, sha256?: string) {
  return !!blocks && (blocks.has(parseAvatarRef(ref)?.cid ?? '') || !!sha256 && blocks.has(sha256))
}
export function getVrmRef(did: string, catalog: AvatarCatalog, online = true, standIn = false): string | undefined {
  const body = catalog.sharedAvatars?.get(did)
  if (!body || !catalog.roles.get(did) || !(online ? !body.remembered : standIn && body.standinVrm)) return
  if (parseAvatarRef(body.vrmRef)?.key && !blockedVrm(catalog.avatarBlocks, body.vrmRef, body.vrmChecksum)) return body.vrmRef.trim()
}

type Live = { body: AvatarBody; peer: string; ts: number; digest: string }
function matchingRights(avatar: Live, policy?: AvatarRightsWire) {
  return policy && policy.peerId === avatar.peer && policy.sha256 && policy.sha256 === avatar.body.vrmChecksum
    ? policy : undefined
}
export function createSharedAvatars(approved: (did: string) => boolean, changed: () => void) {
  const live = new Map<string, Live>()
  const rights = new Map<string, AvatarRightsWire>()
  const nonces = createNonceCache()
  let memory = readMemory()
  let disposed = false

  function apply(did: string) {
    const p = rights.get(did), a = live.get(did), saved = memory.get(did)
    if (a && p?.sha256 && p.sentAt === a.ts && matchingRights(a, p)?.standinVrm && a.ts > (withdrawals().get(did) ?? 0)) {
      if (saved && (saved.ts > a.ts || saved.ts === a.ts && saved.digest >= a.digest)) return
      memory.set(did, { vrmRef: a.body.vrmRef, ts: a.ts, digest: a.digest, sha256: p.sha256, attested: p.attested })
    } else if (saved && (a && a.ts >= saved.ts && (!p || a.ts >= p.sentAt) || p && p.sentAt >= saved.ts
      && (!p.standinVrm || p.sha256 !== saved.sha256 || p.attested !== saved.attested))) {
      // Invalidate the older remembered consent even across a reload. A matching
      // rights frame for the new announcement may still arrive at its timestamp.
      const latest = Math.max(a?.ts ?? 0, p?.sentAt ?? 0)
      if (latest > saved.ts) recordWithdrawal(did, latest - 1)
      memory.delete(did)
    } else return
    memory = writeMemory(memory)
  }
  function projection(did: string): SharedAvatar | undefined {
    if (!approved(did)) return
    const a = live.get(did), p = rights.get(did), m = memory.get(did)
    const matching = a && matchingRights(a, p)
    if (a && (!p || a.ts >= p.sentAt || matching)) {
      const policy = matching && matching.sentAt >= a.ts ? matching : undefined
      if (p?.cleared && p.sentAt >= a.ts) return
      return policy ? { ...a.body, attested: policy.attested, standinVrm: policy.standinVrm && m?.vrmRef === a.body.vrmRef } : a.body
    }
    if (m) return { vrmRef: m.vrmRef, vrmChecksum: m.sha256, attested: m.attested, standinVrm: true, remembered: true }
  }
  function storage(event: StorageEvent) {
    if (event.key !== memoryKey && event.key !== withdrawalKey && event.key !== null) return
    memory = readMemory()
    for (const [did, ts] of withdrawals()) {
      const avatar = live.get(did)
      if (avatar && avatar.ts < ts) live.delete(did)
    }
    changed()
  }
  const expiry = setInterval(() => {
    let expired = false
    for (const [did, a] of live) if (a.ts < Date.now() - 120_000) { live.delete(did); expired = true }
    if (expired) changed()
  }, 60_000)
  window.addEventListener('storage', storage)
  return {
    bodies(): Map<string, SharedAvatar> {
      const result = new Map<string, SharedAvatar>()
      for (const did of new Set([...live.keys(), ...memory.keys()])) {
        const body = projection(did)
        if (body) result.set(did, body)
      }
      return result
    },
    prune(sanitize = false) {
      memory = readMemory(memory)
      for (const did of live.keys()) if (!approved(did)) live.delete(did)
      for (const did of rights.keys()) if (!approved(did)) rights.delete(did)
      let removed = false
      for (const did of memory.keys()) if (!approved(did)) { memory.delete(did); removed = true }
      if (removed || sanitize) memory = writeMemory(memory)
    },
    async receive(raw: Uint8Array, roomId: string, senderPeerId: string, selfPeerId: string, connected = () => true) {
      if (disposed) return
      const accepted = await acceptAvatarMessage(raw, { roomId, senderPeerId, selfPeerId, nonces })
      if (disposed || !connected() || !accepted.ok || !approved(accepted.person) || nonces.admit(accepted.envelope) !== 'admitted') return
      const { person, body, digest, envelope: { ts } } = accepted
      memory = readMemory(memory)
      const old = live.get(person), saved = memory.get(person)
      if ([old, saved].some(prev => prev && (prev.ts > ts || prev.ts === ts && prev.digest > digest))
        || (rights.get(person)?.sentAt ?? 0) > ts || (withdrawals().get(person) ?? 0) > ts) return
      const previous = projection(person)
      if (!parseAvatarRef(body.vrmRef)?.key) {
        // A newer, signed legacy/plaintext announcement must not keep the
        // previous stand-in alive. Never retain or fetch the plaintext ref.
        recordWithdrawal(person, ts)
        live.delete(person)
        if (memory.delete(person)) memory = writeMemory(memory)
        if (previous) changed()
        return
      }
      live.set(person, { body, ts, digest, peer: senderPeerId })
      apply(person)
      if (JSON.stringify(previous) !== JSON.stringify(projection(person))) changed()
    },
    receiveRights(from: string, wire: AvatarRightsWire) {
      const did = personId(wire)
      if (disposed || from !== wire.peerId || !approved(did) || !wire.sha256 && !wire.cleared) return
      memory = readMemory(memory)
      const old = rights.get(did)
      if (old && (old.sentAt > wire.sentAt || old.sentAt === wire.sentAt && old.signature >= wire.signature)
        || (memory.get(did)?.ts ?? 0) > wire.sentAt || (live.get(did)?.ts ?? 0) > wire.sentAt
        || (withdrawals().get(did) ?? 0) > wire.sentAt) return
      const previous = projection(did)
      rights.set(did, wire)
      if (!wire.standinVrm) recordWithdrawal(did, wire.sentAt)
      if (wire.cleared || wire.sha256 !== live.get(did)?.body.vrmChecksum) live.delete(did)
      apply(did)
      if (JSON.stringify(previous) !== JSON.stringify(projection(did))) changed()
    },
    disconnect(peer: string) {
      let removed = false
      for (const [did, a] of live) if (a.peer === peer) { live.delete(did); removed = true }
      if (removed && !disposed) changed()
    },
    dispose() { disposed = true; clearInterval(expiry); window.removeEventListener('storage', storage); live.clear(); rights.clear(); memory.clear() },
  }
}

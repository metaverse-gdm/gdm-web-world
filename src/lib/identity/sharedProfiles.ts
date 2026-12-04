import { compareRecords } from '@tik-choco/mistseed/envelope'
import { acceptProfileRecord, buildProfileEnvelope, publishSharedProfile, readSharedProfile, subscribeSharedProfile } from '@tik-choco/mistseed/profile'
import type { AcceptedProfileRecord, ProfileBody, ProfileContent } from '@tik-choco/mistseed/profile'
import type { DelegationV1, DidIdentity } from '@tik-choco/mistseed/identity'
import { withTimeout } from '@tik-choco/mistseed/avatar/core'
import { APP_ID } from '../../config'
import { getBlob, opfsReplica, pinBlob } from '../mistClient'
import { attachReplicaMirror } from '../mirror'

const KEY = 'gdm-world:profiles:v2'
const busOptions = { app: APP_ID }
const STORAGE_TIMEOUT = 10_000
const RETRY_DELAYS_MS = [5_000, 10_000] as const
type PointerRead = { cid: string; person: string; attempts: number; pending?: boolean }
export type SharedProfile = { raw: string; record: AcceptedProfileRecord }

/** Keep the original signed JSON, not just the body's known-field projection. */
export async function acceptSharedProfile(input: string | Uint8Array): Promise<SharedProfile | undefined> {
  const accepted = await acceptProfileRecord(input)
  if (!accepted.ok) return
  return { raw: typeof input === 'string' ? input : new TextDecoder('utf-8', { fatal: true }).decode(input), record: accepted }
}

export function createSharedProfileStore() {
  const winners = new Map<string, SharedProfile>()
  const winningRaw = new Set<string>()
  const listeners = new Set<() => void>()
  return {
    get: () => [...winners.values()],
    winner: (person: string) => winners.get(person),
    hasRaw: (raw: string) => winningRaw.has(raw),
    merge(records: readonly SharedProfile[]) {
      let changed = false
      for (const profile of records) {
        const person = profile.record.person
        const previous = winners.get(person)
        if (previous && compareRecords(profile.record, previous.record) <= 0) continue
        if (previous) winningRaw.delete(previous.raw)
        winners.set(person, profile)
        winningRaw.add(profile.raw)
        changed = true
      }
      if (changed) for (const listener of listeners) listener()
      return changed
    },
    bodies: () => new Map([...winners].map(([person, { record }]) => [person, record.body] as const)),
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
}

export async function parseSharedProfiles(value: unknown): Promise<{ records: SharedProfile[] }> {
  if (!value || typeof value !== 'object' || !('v' in value) || value.v !== 1
    || !('records' in value) || !Array.isArray(value.records)) throw new Error('Invalid profile snapshot')
  const records: SharedProfile[] = []
  for (const raw of value.records) {
    if (typeof raw !== 'string') continue
    const profile = await acceptSharedProfile(raw)
    if (profile) records.push(profile)
  }
  return { records }
}

export async function signSharedProfile(identity: DidIdentity, person: string, delegation: DelegationV1 | undefined,
  body: ProfileContent, previous?: SharedProfile): Promise<SharedProfile> {
  const envelope = await buildProfileEnvelope(identity, {
    personId: person, delegation, body, now: Date.now(),
    previous: previous && { rev: previous.record.envelope.rev, body: previous.record.body },
  })
  const signed = await acceptSharedProfile(JSON.stringify(envelope))
  if (!signed) throw new Error('Invalid signed profile')
  return signed
}

/** Uses the existing MistNode/content store, not mistseed's independent node. */
export function createSharedProfiles(selfId: () => string, changed: () => void) {
  const store = createSharedProfileStore()
  const mirror = attachReplicaMirror(store, opfsReplica(KEY), {
    key: KEY, parse: parseSharedProfiles,
    serialize: records => JSON.stringify({ v: 1, records: records.map(profile => profile.raw) }),
  })
  let disposed = false
  let sharedRead = Promise.resolve()
  let pointerDigest: string | undefined
  let lastRead: { cid: string; person: string } | undefined
  let target: PointerRead | undefined
  let peerAvailable = false
  let retry: ReturnType<typeof setTimeout> | undefined
  const unsubscribe = store.subscribe(changed)
  async function receiveMany(raws: readonly (string | Uint8Array)[]) {
    if (disposed) return
    const profiles: SharedProfile[] = []
    for (const raw of raws) {
      try {
        const text = typeof raw === 'string' ? raw : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw)
        // History announcements may repeat an already verified winner verbatim.
        if (store.hasRaw(text)) continue
      } catch { continue }
      const profile = await acceptSharedProfile(raw)
      if (profile) profiles.push(profile)
    }
    if (!disposed) store.merge(profiles)
  }
  function cancelRetry() {
    clearTimeout(retry)
    retry = undefined
  }
  function active(read: PointerRead) {
    return !disposed && target === read && selfId() === read.person
  }
  function resolved(read: PointerRead) {
    return lastRead?.cid === read.cid && lastRead.person === read.person
  }
  function scheduleRetry() {
    if (!target || !active(target) || !peerAvailable || target.pending || resolved(target) || retry !== undefined) return
    const delay = RETRY_DELAYS_MS[target.attempts - 1]
    if (delay === undefined) return
    const requested = target
    retry = setTimeout(() => {
      retry = undefined
      void readPointer(requested, true)
    }, delay)
  }
  function readPointer(read: PointerRead, isRetry = false) {
    read.pending = true
    sharedRead = sharedRead.then(async () => {
      if (!active(read) || resolved(read) || isRetry && !peerAvailable) return
      read.attempts++
      try {
        const bytes = await withTimeout(getBlob(read.cid), STORAGE_TIMEOUT)
        if (!bytes) return
        const profile = await acceptSharedProfile(bytes)
        if (active(read) && profile?.record.person === read.person) {
          lastRead = { cid: read.cid, person: read.person }
          pointerDigest = profile.record.digest
          store.merge([profile])
        }
      } catch { /* A pointer is an untrusted hint; keep the last verified winner. */ }
    }).finally(() => {
      read.pending = false
      scheduleRetry()
    })
    return sharedRead
  }
  function readShared() {
    if (disposed) return sharedRead
    const cid = readSharedProfile(busOptions)?.cid
    const person = selfId()
    if (target?.cid === cid && target?.person === person) return sharedRead
    cancelRetry()
    target = cid && /^[A-Za-z0-9:_-]{1,128}$/.test(cid) ? { cid, person, attempts: 0 } : undefined
    return target ? readPointer(target) : sharedRead
  }
  const offBus = subscribeSharedProfile(() => { void readShared() }, busOptions)
  function unresolvedPointer() {
    const pointer = readSharedProfile(busOptions)
    return !!pointer && (lastRead?.cid !== pointer.cid || lastRead.person !== selfId())
  }
  const ready = mirror.ready.then(readShared)
  async function announceShared(profile: SharedProfile) {
    if (disposed || selfId() !== profile.record.person || pointerDigest === profile.record.digest) return
    try {
      const cid = await withTimeout(pinBlob('tc-profile.json', new TextEncoder().encode(profile.raw)), STORAGE_TIMEOUT)
      // A same-origin notification may have arrived while storage was writing.
      await sharedRead
      if (disposed || selfId() !== profile.record.person || store.winner(profile.record.person) !== profile) return
      publishSharedProfile(cid, busOptions)
      if (readSharedProfile(busOptions)?.cid === cid) {
        pointerDigest = profile.record.digest
        lastRead = { cid, person: profile.record.person }
      }
    } catch { /* Local/peer updates remain available if content storage is offline. */ }
  }
  return {
    ...store, ready, receive: (raw: string | Uint8Array) => receiveMany([raw]), receiveMany,
    readShared, unresolvedPointer, announceShared, settled: () => sharedRead,
    setPeerAvailable(available: boolean) {
      if (disposed) return
      peerAvailable = available
      if (available) scheduleRetry()
      else cancelRetry()
    },
    dispose() { disposed = true; cancelRetry(); offBus(); unsubscribe(); mirror.dispose() },
  }
}

export type SharedProfileBodies = ReadonlyMap<string, ProfileBody>

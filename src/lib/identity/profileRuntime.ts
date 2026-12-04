import { nextProfileRevision, validateProfileBody } from '@tik-choco/mistseed/profile'
import type { ProfileContent } from '@tik-choco/mistseed/profile'
import type { DelegationV1, DidIdentity } from '@tik-choco/mistseed/identity'
import type { Catalog } from '../catalogStore'
import type { ProfileRecord } from '../wires'
import { getProfile, legacyProfileBody, migrateProfileImage, publishLegacyProfile } from './gdmBackend'
import { createSharedProfiles, signSharedProfile } from './sharedProfiles'
import type { SharedProfile } from './sharedProfiles'
import type { ProfilePatch } from './types'

/** Serializes local edits and startup migration against verified profile winners. */
export function createProfileRuntime(options: {
  identity: DidIdentity
  self(): { id: string; delegation?: DelegationV1 }
  catalog(): Catalog
  legacyReady: Promise<void>
  preferredName(): string | undefined
  publishLegacy(wire: ProfileRecord): void
  sendProfile(raw: string): void
  changed(): void
}) {
  const { self, catalog, legacyReady, preferredName, publishLegacy, sendProfile, changed } = options
  const shared = createSharedProfiles(() => self().id, changed)
  let disposed = false
  let writes = Promise.resolve()
  let bootstrapping = false
  let bootstrapAgain = false
  let mirroredProfile: string | undefined
  let observedPerson = self().id
  const eligible = (did: string) => !disposed && self().id === did && !!catalog().roles.get(did)

  function enqueue(operation: () => Promise<void>) {
    const next = writes.then(async () => {
      await Promise.all([legacyReady, shared.ready])
      await shared.settled()
      if (!disposed) await operation()
    })
    writes = next.catch(() => {})
    return next
  }
  async function mirrorLegacy(did: string, profile: SharedProfile) {
    const identity = options.identity
    await publishLegacyProfile(identity, did, profile.record.body, {
      current: () => catalog().profiles.get(did),
      eligible: () => options.identity === identity && eligible(did) && shared.winner(did) === profile, publish: publishLegacy,
    })
  }
  /** Write complete v2 snapshots, keeping v1 as a separate compatible copy. */
  async function write(did: string, patch: ProfilePatch, bootstrap = false) {
    while (eligible(did)) {
      const previous = shared.winner(did)
      const legacy = catalog().profiles.get(did)
      if (bootstrap && previous) {
        if (mirroredProfile !== previous.record.digest) {
          await mirrorLegacy(did, previous)
          if (eligible(did) && shared.winner(did) === previous) sendProfile(previous.raw)
          mirroredProfile = previous.record.digest
        }
        await shared.announceShared(previous)
        return
      }
      // Do not replace an unresolved same-origin CID with an automatic legacy
      // migration. An explicit edit may still be made offline.
      if (bootstrap && shared.unresolvedPointer()) return
      const old = previous?.record.body ?? (legacy && (bootstrap ? legacyProfileBody(legacy) : getProfile(did, catalog())))
      // If the old content cannot be represented in v2, do not silently drop it.
      if (bootstrap && legacy && !old) return
      const displayName = patch.displayName ?? old?.displayName ?? preferredName()?.trim()
      if (!displayName) {
        if (bootstrap) return
        throw new Error('入力内容を確認してください。')
      }
      const bio = patch.bio === undefined ? old?.bio : patch.bio || undefined
      let imageCid = patch.imageCid === undefined ? old?.imageCid : patch.imageCid ?? undefined
      if (!previous && patch.imageCid === undefined && imageCid) imageCid = await migrateProfileImage(imageCid)
      const links = patch.links === undefined ? old?.links : patch.links.length ? patch.links : undefined
      const color = patch.color === undefined ? old?.color : patch.color ?? undefined
      const emoji = patch.emoji === undefined ? old?.emoji : patch.emoji ?? undefined
      const content: ProfileContent = { displayName, ...(bio !== undefined && { bio }), ...(imageCid !== undefined && { imageCid }),
        ...(links?.length && { links }), ...(color !== undefined && { color }), ...(emoji !== undefined && { emoji }) }
      const checked = validateProfileBody({ ...content, updatedAt: 0 })
      if (!checked.ok) throw new Error('入力内容を確認してください。')
      const revision = previous && { rev: previous.record.envelope.rev, body: previous.record.body }
      if (previous && revision && nextProfileRevision(revision, content, Date.now()).body.updatedAt === revision.body.updatedAt) {
        await mirrorLegacy(did, previous)
        mirroredProfile = previous.record.digest
        await shared.announceShared(previous)
        return
      }
      if (!eligible(did)) return
      const identity = options.identity
      const signed = await signSharedProfile(identity, did, self().delegation, content, previous)
      await shared.settled()
      if (!eligible(did)) return
      // Rebase if the same person published elsewhere during the async signing.
      if (options.identity !== identity || shared.winner(did) !== previous || catalog().profiles.get(did)?.signature !== legacy?.signature) continue
      shared.merge([signed])
      sendProfile(signed.raw)
      await mirrorLegacy(did, signed)
      mirroredProfile = signed.record.digest
      await shared.announceShared(signed)
      return
    }
  }
  function bootstrap() {
    if (!eligible(self().id)) return
    if (bootstrapping) { bootstrapAgain = true; return }
    bootstrapping = true
    void enqueue(() => write(self().id, {}, true))
      .catch(reason => console.error('profile publish', reason)).finally(() => {
        bootstrapping = false
        if (bootstrapAgain) { bootstrapAgain = false; bootstrap() }
      })
  }
  async function retrySharedProfile() {
    // A peer can connect while the startup fetch is still failing.
    await shared.ready
    await shared.settled()
    if (!disposed && shared.unresolvedPointer()) {
      await shared.readShared()
      bootstrap()
    }
  }
  return {
    ready: shared.ready,
    subscribe: shared.subscribe,
    bodies: shared.bodies,
    receive: shared.receive,
    receiveMany: shared.receiveMany,
    snapshot: () => shared.get().filter(profile => catalog().roles.get(profile.record.person)).map(profile => profile.raw),
    bootstrap,
    retrySharedProfile,
    identityChanged() {
      const person = self().id
      if (person !== observedPerson || shared.unresolvedPointer()) {
        observedPerson = person
        void shared.readShared().then(bootstrap)
      }
      bootstrap()
    },
    write: (did: string, patch: ProfilePatch) => enqueue(() => write(did, patch)),
    dispose() { disposed = true; shared.dispose() },
  }
}

import { computeAuthorizations, computeAuthorizationState } from './authz'
import { MAX_PROJECT_REACTIONS } from './emoji'
import { compareStrings } from './wireSign'
import { isLibrary, LIMITS, MEMBERS_SCOPE, personId } from './wires'
import { indexLibrary } from './library/index'
import type { LibraryIndex } from './library/index'
import type { SharedProfileBodies } from './identity/sharedProfiles'
import type { SharedAvatarBodies } from './identity/sharedAvatars'
import type {
  AvatarBlockRecord, CatalogRecord, DeleteRecord, GroupDeleteRecord, GroupRecord, MembershipRecord, PolicyRecord, ProfileRecord, ProjectRecord, Role,
  ReactionRecord, ReviewRecord, ReviewDeleteRecord, StatusRecord, LibraryRecord, StandInRecord, StandInNoteRecord, StandInNoteDeleteRecord,
  SealedProjectRecord, SealedReviewRecord,
} from './wires'

export function mergeRecords<T extends { signature: string }>(left: readonly T[], right: readonly T[]): T[] {
  const records = new Map([...left, ...right].map(record => [record.signature, record]))
  return [...records.values()].sort((a, b) => compareStrings(a.signature, b.signature))
}

type AnyProject = ProjectRecord | SealedProjectRecord
type AnyReview = ReviewRecord | SealedReviewRecord
type Owned = AnyProject | GroupRecord
type Removal = DeleteRecord | GroupDeleteRecord

const claimOrder = (a: Owned, b: Owned) =>
  a.createdAt - b.createdAt || compareStrings(personId(a), personId(b)) || compareStrings(a.fromId, b.fromId)
export const editOrder = (a: Owned, b: Owned) =>
  a.updatedAt - b.updatedAt || a.rev - b.rev || compareStrings(a.signature, b.signature)
const deleteOrder = (a: Removal, b: Removal) =>
  a.deletedAt - b.deletedAt || compareStrings(a.signature, b.signature)
const membershipOrder = (a: MembershipRecord, b: MembershipRecord) =>
  a.updatedAt - b.updatedAt || compareStrings(a.signature, b.signature)

/**
 * A group as currently shown. Listed people with a current role are `members`
 * once they accept (owner first), `invited` until they answer, and `declined`
 * after declining or leaving; a declined person can still accept later.
 */
export type GroupView = { record: GroupRecord; owner: string; members: string[]; invited: string[]; declined: string[] }

export type Catalog = {
  roles: Map<string, Role | null>
  /** Current effective grant timestamp; root admins have no signed approval. */
  approvedAt: Map<string, number>
  /** Works this viewer can read: public ones, and the opened form of sealed ones. */
  projects: Map<string, ProjectRecord>
  /** Current works and reviews that are not public, whether or not this viewer may read them. */
  sealed?: { projects: Map<string, SealedProjectRecord>; reviews: SealedReviewRecord[] }
  owners: Map<string, AnyProject>
  tombstones: Map<string, DeleteRecord>
  profiles: Map<string, ProfileRecord>
  /** Verified tc:profile projections, restricted to current members like legacy profiles. */
  sharedProfiles?: SharedProfileBodies
  /** Verified room-bound avatar announcements for approved identities. */
  sharedAvatars?: SharedAvatarBodies
  avatarBlocks: ReadonlySet<string>
  groups: Map<string, GroupView>
  groupMemberships: Map<string, MembershipRecord>
  reactions: Map<string, ProjectReactionHistory>
  reviews: Map<string, ReviewRecord[]>
  /** Each approved person's latest status record; it may be a clear or already expired. */
  statuses: Map<string, StatusRecord>
  /** Latest opt-in settings, including disabled records. */
  standins: Map<string, StandInRecord>
  standinNotes: Map<string, StandInNoteRecord[]>
  /** Threads, skills and group keys. Bodies of group-only records are still sealed here. */
  library?: LibraryIndex
}

/** Opens sealed records for one viewer; returns nothing while their key is missing. */
export type SealedReader = {
  self: string
  project(record: SealedProjectRecord): ProjectRecord | undefined
  review(record: SealedReviewRecord): ReviewRecord | undefined
}
/** People who read what is sealed for a scope: all approved members, or the current members of a group. */
export function scopeMembers({ roles, groups }: Pick<Catalog, 'roles' | 'groups'>, scope: string): readonly string[] {
  return scope === MEMBERS_SCOPE ? [...roles].flatMap(([did, role]) => role ? [did] : []) : groups.get(scope)?.members ?? []
}
export const inScope = ({ roles, groups }: Pick<Catalog, 'roles' | 'groups'>, scope: string, did: string) =>
  !!roles.get(did) && (scope === MEMBERS_SCOPE || !!groups.get(scope)?.members.includes(did))

type SealedView = Pick<Catalog, 'roles' | 'groups' | 'projects' | 'sealed'>
/** Why a current work cannot be shown: its key has not arrived yet, or this person is not one of its readers. */
export function sealedState(catalog: SealedView, projectId: string, self: string): 'waiting' | 'restricted' | undefined {
  const record = catalog.sealed?.projects.get(projectId)
  if (!record || catalog.projects.has(projectId)) return undefined
  const scope = record.sealed.groupId
  const author = personId(record)
  return author === self || inScope(catalog, scope, self) && inScope(catalog, scope, author) ? 'waiting' : 'restricted'
}
/** Works shared with this person that wait for a key from another member's device. */
export const waitingWorks = (catalog: SealedView, self: () => string) =>
  [...catalog.sealed?.projects.keys() ?? []].filter(id => sealedState(catalog, id, self()) === 'waiting').length

type ProjectReactionHistory = {
  byAuthor: Map<string, Map<string, ReactionRecord>>
  firstReacted: Map<string, number>
}

export type ProjectReaction = { emoji: string; count: number; mine: boolean }

export function projectReactions(catalog: Catalog, projectId: string, self: string): ProjectReaction[] {
  const history = catalog.reactions.get(projectId)
  if (!history) return []
  const totals = new Map<string, ProjectReaction>()
  for (const [author, records] of history.byAuthor) {
    for (const record of records.values()) {
      if (!record.active) continue
      const total = totals.get(record.emoji) ?? { emoji: record.emoji, count: 0, mine: false }
      total.count++
      total.mine ||= author === self
      totals.set(record.emoji, total)
    }
  }
  return [...totals.values()].sort((a, b) => b.count - a.count
    || history.firstReacted.get(a.emoji)! - history.firstReacted.get(b.emoji)!
    || compareStrings(a.emoji, b.emoji))
}

export const reactionOrder = (a: ReactionRecord | AnyReview, b: ReactionRecord | AnyReview) =>
  a.updatedAt - b.updatedAt || compareStrings(a.signature, b.signature)
const reviewKey = (projectId: string, author: string, reviewId: string) => `${projectId} ${author} ${reviewId}`

export type RoleAt = (did: string, at: number) => Role | null | undefined

/**
 * Shared ownership rules for projects and groups. Revision 1 claims the UUID,
 * later revisions can arrive first but cannot replace the original author,
 * and a tombstone at or after the latest edit hides the resource.
 */
function resolveOwned<T extends Owned, D extends Removal>(
  upserts: ReadonlyMap<string, T[]>, deletes: readonly D[], idOf: (record: D) => string,
  roles: ReadonlyMap<string, Role | null>, roleAt: RoleAt,
) {
  const eligibleClaim = (record: T) => roles.get(personId(record)) || roleAt(personId(record), record.createdAt)
  const owners = new Map<string, T>()
  const live = new Map<string, T>()
  const tombstones = new Map<string, D>()
  for (const [id, list] of upserts) {
    list.sort(claimOrder)
    const owner = list.find(record => record.rev === 1 && eligibleClaim(record))
    if (!owner) continue
    owners.set(id, owner)
    const author = personId(owner)
    if (!roles.get(author)) continue
    const latest = list.reduce((winner, record) =>
      personId(record) === author && record.createdAt === owner.createdAt && editOrder(record, winner) > 0
        ? record : winner, owner)
    live.set(id, latest)
  }
  for (const record of deletes) {
    const id = idOf(record)
    const owner = owners.get(id)
    const author = personId(record)
    const role = roles.get(author)
    const oldRole = role === 'admin' ? null : roleAt(author, record.deletedAt)
    if (!(role === 'admin' || oldRole === 'admin' || (role || oldRole) && (!owner || personId(owner) === author))) continue
    const previous = tombstones.get(id)
    if (!previous || deleteOrder(record, previous) > 0) tombstones.set(id, record)
  }
  for (const [id, tombstone] of tombstones) {
    const latest = live.get(id)
    if (latest && tombstone.deletedAt >= latest.updatedAt) live.delete(id)
  }
  return { owners, live, tombstones }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

export function deriveCatalog(records: readonly CatalogRecord[], roots: readonly string[], now: number, sharedProfiles?: SharedProfileBodies,
  sharedAvatars?: SharedAvatarBodies, reader?: SealedReader): Catalog {
  const policy: PolicyRecord[] = []
  const upserts = new Map<string, AnyProject[]>()
  const deletes: DeleteRecord[] = []
  const groupUpserts = new Map<string, GroupRecord[]>()
  const groupDeletes: GroupDeleteRecord[] = []
  const memberships = new Map<string, MembershipRecord>()
  const profiles = new Map<string, ProfileRecord>()
  const reactionRecords: ReactionRecord[] = []
  const reviewRecords: AnyReview[] = []
  const reviewDeletes: ReviewDeleteRecord[] = []
  const statuses = new Map<string, StatusRecord>()
  const standins = new Map<string, StandInRecord>()
  const noteRecords: StandInNoteRecord[] = []
  const noteDeletes: StandInNoteDeleteRecord[] = []
  const blocks: AvatarBlockRecord[] = []
  const libraryRecords: LibraryRecord[] = []
  for (const record of records) {
    if (isLibrary(record)) { libraryRecords.push(record); continue }
    switch (record.type) {
      case 'gdmw:avatar-block': blocks.push(record); break
      case 'gdmw:approval':
      case 'gdmw:revocation': policy.push(record); break
      case 'gdmw:project-delete': deletes.push(record); break
      case 'gdmw:project-sealed':
      case 'gdmw:project-upsert': push(upserts, record.projectId, record); break
      case 'gdmw:group-upsert':
        // This ID means all approved members; a group must not be able to claim it.
        if (record.groupId !== MEMBERS_SCOPE) push(groupUpserts, record.groupId, record)
        break
      case 'gdmw:group-delete': groupDeletes.push(record); break
      case 'gdmw:reaction': reactionRecords.push(record); break
      case 'gdmw:review-sealed':
      case 'gdmw:review': reviewRecords.push(record); break
      case 'gdmw:review-delete': reviewDeletes.push(record); break
      case 'gdmw:standin-note': noteRecords.push(record); break
      case 'gdmw:standin-note-delete': noteDeletes.push(record); break
      case 'gdmw:status': {
        const did = personId(record)
        const previous = statuses.get(did)
        if (!previous || (record.setAt - previous.setAt || compareStrings(record.signature, previous.signature)) > 0) statuses.set(did, record)
        break
      }
      case 'gdmw:standin': {
        const did = personId(record)
        const previous = standins.get(did)
        if (!previous || (record.updatedAt - previous.updatedAt || compareStrings(record.signature, previous.signature)) > 0) standins.set(did, record)
        break
      }
      case 'gdmw:group-membership': {
        const key = `${record.groupId} ${personId(record)}`
        const previous = memberships.get(key)
        if (!previous || membershipOrder(record, previous) > 0) memberships.set(key, record)
        break
      }
      case 'gdmw:profile': {
        const did = personId(record)
        const previous = profiles.get(did)
        if (!previous || (record.updatedAt - previous.updatedAt || compareStrings(record.signature, previous.signature)) > 0) {
          profiles.set(did, record)
        }
      }
    }
  }

  const { roles, approvedAt } = computeAuthorizationState(policy, roots, now)
  for (const did of profiles.keys()) if (!roles.get(did)) profiles.delete(did)
  for (const did of statuses.keys()) if (!roles.get(did)) statuses.delete(did)
  for (const did of standins.keys()) if (!roles.get(did)) standins.delete(did)
  const historicallyEligible = new Set(policy.filter(record => record.type === 'gdmw:approval').map(record => record.subject))
  const historicalRoles = new Map<number, ReturnType<typeof computeAuthorizations>>()
  const roleAt: RoleAt = (did, at) => {
    if (!historicallyEligible.has(did) || at > now) return null
    let historical = historicalRoles.get(at)
    if (!historical) {
      historical = computeAuthorizations(policy, roots, at)
      historicalRoles.set(at, historical)
    }
    return historical.get(did)
  }

  const { owners, live: works, tombstones } = resolveOwned(upserts, deletes, record => record.projectId, roles, roleAt)
  const groups = new Map<string, GroupView>()
  const groupMemberships = new Map<string, MembershipRecord>()
  for (const [id, record] of resolveOwned(groupUpserts, groupDeletes, record => record.groupId, roles, roleAt).live) {
    const owner = personId(record)
    const members = [owner]
    const invited: string[] = []
    const declined: string[] = []
    for (const did of record.members) {
      if (did === owner || !roles.get(did)) continue
      const key = `${id} ${did}`
      const membership = memberships.get(key)
      if (membership) groupMemberships.set(key, membership)
      const joined = membership?.joined
      const list = joined ? members : joined === false ? declined : invited
      list.push(did)
    }
    groups.set(id, { record, owner, members, invited, declined })
  }
  const projects: Catalog['projects'] = new Map()
  const sealed: NonNullable<Catalog['sealed']> = { projects: new Map(), reviews: [] }
  const canRead = (scope: string) => !!reader && inScope({ roles, groups }, scope, reader.self)
  for (const [id, record] of works) {
    if (record.type === 'gdmw:project-upsert') { projects.set(id, record); continue }
    sealed.projects.set(id, record)
    // Authors keep their own work even after leaving its group. Everyone else needs the author to still belong there.
    const author = personId(record)
    const scope = record.sealed.groupId
    const work = reader && (author === reader.self || canRead(scope) && inScope({ roles, groups }, scope, author)) ? reader.project(record) : undefined
    if (work) projects.set(id, work)
  }
  const reactions: Catalog['reactions'] = new Map()
  // Replay in signed timestamp/signature order so every peer enforces the same
  // cap, even when messages arrive out of order. Dropped activations do not
  // suddenly become active when another emoji is removed.
  const activeCounts = new Map<Map<string, ReactionRecord>, number>()
  for (const record of reactionRecords.sort(reactionOrder)) {
    const author = personId(record)
    if (!roles.get(author) || !projects.has(record.projectId)) continue
    const history = reactions.get(record.projectId) ?? { byAuthor: new Map(), firstReacted: new Map() }
    const records = history.byAuthor.get(author) ?? new Map<string, ReactionRecord>()
    const previous = records.get(record.emoji)?.active ?? false
    const count = activeCounts.get(records) ?? 0
    if (record.active && !previous && count >= MAX_PROJECT_REACTIONS) continue
    records.set(record.emoji, record)
    activeCounts.set(records, count + Number(record.active) - Number(previous))
    if (record.active && !history.firstReacted.has(record.emoji)) history.firstReacted.set(record.emoji, record.updatedAt)
    history.byAuthor.set(author, records)
    reactions.set(record.projectId, history)
  }
  // Deletions are permanent for this author-scoped review ID, even if
  // delivered before the review or followed by another edit.
  const deleted = new Set<string>()
  for (const record of reviewDeletes) {
    const actor = personId(record)
    const role = roles.get(actor)
    const historical = roleAt(actor, record.deletedAt)
    if (role === 'admin' || historical === 'admin' || actor === record.author && (role || historical)) {
      deleted.add(reviewKey(record.projectId, record.author, record.reviewId))
    }
  }
  const latestReviews = new Map<string, AnyReview>()
  for (const record of reviewRecords) {
    const author = personId(record)
    const key = reviewKey(record.projectId, author, record.reviewId)
    if (!roles.get(author) || !works.has(record.projectId) || deleted.has(key)) continue
    const previous = latestReviews.get(key)
    if (!previous || reactionOrder(record, previous) > 0) latestReviews.set(key, record)
  }
  const reviews: Catalog['reviews'] = new Map()
  for (const record of [...latestReviews.values()].sort((a, b) => b.createdAt - a.createdAt || compareStrings(a.signature, b.signature))) {
    const work = projects.get(record.projectId)
    if (record.type === 'gdmw:review') {
      if (work) push(reviews, record.projectId, record)
      continue
    }
    sealed.reviews.push(record)
    const author = personId(record)
    const scope = record.sealed.groupId
    const trusted = inScope({ roles, groups }, scope, author) || !!work && personId(work) === author
    if (!work || !reader || !trusted || !(canRead(scope) || author === reader.self || personId(work) === reader.self)) continue
    const review = reader.review(record)
    if (review) push(reviews, record.projectId, review)
  }
  const retracted = new Set(noteDeletes.map(record => `${personId(record)} ${record.subject} ${record.noteSignature}`))
  const standinNotes: Catalog['standinNotes'] = new Map()
  const seenNotes = new Set<string>()
  for (const note of noteRecords.sort((a, b) => b.createdAt - a.createdAt || compareStrings(a.signature, b.signature))) {
    const author = personId(note)
    if (author === note.subject || !roles.get(author) || !roles.get(note.subject)
      || retracted.has(`${author} ${note.subject} ${note.signature}`) || seenNotes.has(note.signature)) continue
    const work = note.projectId && owners.get(note.projectId)
    if (note.projectId && (!work || personId(work) !== note.subject)) continue
    if ((standinNotes.get(note.subject)?.length ?? 0) >= LIMITS.standinNotes) continue
    seenNotes.add(note.signature)
    push(standinNotes, note.subject, note)
  }
  const avatarBlocks = new Set<string>()
  for (const block of blocks) {
    const admin = personId(block)
    if (roles.get(admin) === 'admin' || roleAt(admin, block.blockedAt) === 'admin') avatarBlocks.add(block.sha256 ?? block.cid!)
  }
  const library = indexLibrary(libraryRecords, { roles, roleAt, groups }, now)
  return { library, roles, approvedAt, projects, sealed, owners, tombstones, profiles, groups, groupMemberships, reactions, reviews, statuses, standins, standinNotes, avatarBlocks,
    ...(sharedProfiles && { sharedProfiles: new Map([...sharedProfiles].filter(([did]) => roles.get(did))) }),
    ...(sharedAvatars && { sharedAvatars: new Map([...sharedAvatars].filter(([did]) => roles.get(did))) }) }
}

/** The group a project is shown under, while its author is a current member. */
export function projectGroup(catalog: Pick<Catalog, 'groups'>, project: ProjectRecord) {
  const group = project.groupId === undefined ? undefined : catalog.groups.get(project.groupId)
  return group?.members.includes(personId(project)) ? group : undefined
}

export function createRecordStore<T extends { signature: string }>(keyOf: (record: T) => string = record => record.signature) {
  const byKey = new Map<string, T>()
  const listeners = new Set<() => void>()
  let cache: T[] | undefined
  return {
    get: () => cache ??= mergeRecords([], [...byKey.values()]),
    has: (signature: string) => byKey.has(signature),
    merge(incoming: readonly T[]) {
      let changed = false
      for (const record of incoming) {
        const key = keyOf(record)
        if (byKey.get(key)?.signature === record.signature) continue
        byKey.set(key, record)
        changed = true
      }
      if (changed) {
        cache = undefined
        for (const cb of listeners) cb()
      }
      return changed
    },
    subscribe(cb: () => void) {
      listeners.add(cb)
      return () => { listeners.delete(cb) }
    },
  }
}

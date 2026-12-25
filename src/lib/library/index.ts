import { verifyDelegationSync } from '../delegation'
import type { Catalog, RoleAt } from '../catalogStore'
import { inScope } from '../scope'
import { compareStrings } from '../wireSign'
import { personId } from '../wires'
import type {
  LibraryDelete, LibraryGrant, LibraryItem, LibraryKey, LibraryMark, LibraryRecord, LibraryReply, LibrarySkill, LibraryThread,
} from '../wires'

export type ThreadRecord = LibraryRecord<LibraryThread>
export type ReplyRecord = LibraryRecord<LibraryReply>
export type SkillRecord = LibraryRecord<LibrarySkill>
export type GrantRecord = LibraryRecord<LibraryGrant>

/** Everything that can be decided from signatures and roles alone, before any group key is applied. */
export type LibraryIndex = {
  threads: Map<string, ThreadRecord>
  /** Oldest first. Deleted replies keep their place so that later numbers do not move. */
  replies: Map<string, { record: ReplyRecord; deleted: boolean }[]>
  /** The latest version of each skill. */
  skills: Map<string, SkillRecord>
  votes: Map<string, Set<string>>
  downloads: Map<string, Set<string>>
  pinned: Set<string>
  /** Encryption keys by person, then by device DID. */
  devices: Map<string, Map<string, string>>
  grants: GrantRecord[]
}

type Context = Pick<Catalog, 'roles' | 'groups'> & { roleAt: RoleAt }

export const groupIdOf = (record: ThreadRecord | ReplyRecord | SkillRecord) => record.sealed?.groupId

function addTo<K, V>(map: Map<K, Set<V>>, key: K, value: V) {
  const set = map.get(key)
  if (set) set.add(value)
  else map.set(key, new Set([value]))
}

export function indexLibrary(records: readonly LibraryRecord[], { roles, roleAt, groups }: Context, now: number): LibraryIndex {
  const threadRecords: ThreadRecord[] = []
  const replyRecords: ReplyRecord[] = []
  const skillRecords: SkillRecord[] = []
  const deletes: LibraryRecord<LibraryDelete>[] = []
  const marks = new Map<string, LibraryRecord<LibraryMark>>()
  const keys = new Map<string, LibraryRecord<LibraryKey>>()
  const grants: GrantRecord[] = []
  for (const record of records) {
    switch (record.type) {
      case 'gdmw:library-thread': threadRecords.push(record); break
      case 'gdmw:library-reply': replyRecords.push(record); break
      case 'gdmw:library-skill': skillRecords.push(record); break
      case 'gdmw:library-delete': deletes.push(record); break
      case 'gdmw:library-grant': grants.push(record); break
      case 'gdmw:library-mark': {
        const key = `${record.mark} ${record.id} ${personId(record)}`
        const previous = marks.get(key)
        if (!previous || (record.updatedAt - previous.updatedAt || compareStrings(record.signature, previous.signature)) > 0) marks.set(key, record)
        break
      }
      case 'gdmw:library-key': {
        const previous = keys.get(record.fromId)
        if (!previous || (record.updatedAt - previous.updatedAt || compareStrings(record.signature, previous.signature)) > 0) keys.set(record.fromId, record)
      }
    }
  }

  // A signature only proves who wrote a record. Limited records also need a writer who is one of their readers now.
  const writes = (record: ThreadRecord | ReplyRecord | SkillRecord) => {
    const author = personId(record)
    const groupId = groupIdOf(record)
    return !!roles.get(author) && (groupId === undefined || inScope({ roles, groups }, groupId, author))
  }
  const removed = new Set<string>()
  for (const record of deletes) {
    const actor = personId(record)
    const historical = roleAt(actor, record.deletedAt)
    if (roles.get(actor) === 'admin' || historical === 'admin' || actor === record.author && (roles.get(actor) || historical)) {
      removed.add(`${record.item} ${record.author} ${record.id}`)
    }
  }
  const isRemoved = (item: LibraryItem, id: string, author: string) => removed.has(`${item} ${author} ${id}`)

  const oldest = (a: ThreadRecord | ReplyRecord, b: ThreadRecord | ReplyRecord) =>
    a.createdAt - b.createdAt || compareStrings(a.signature, b.signature)
  const threads: LibraryIndex['threads'] = new Map()
  for (const record of threadRecords.filter(writes).sort(oldest)) if (!threads.has(record.threadId)) threads.set(record.threadId, record)
  for (const [id, record] of threads) if (isRemoved('thread', id, personId(record))) threads.delete(id)

  const replies: LibraryIndex['replies'] = new Map()
  const seenReplies = new Set<string>()
  for (const record of replyRecords.filter(writes).sort(oldest)) {
    const thread = threads.get(record.threadId)
    // A reply never widens or narrows who can read the thread.
    if (!thread || groupIdOf(record) !== groupIdOf(thread) || record.createdAt < thread.createdAt || seenReplies.has(record.replyId)) continue
    seenReplies.add(record.replyId)
    const list = replies.get(record.threadId) ?? []
    list.push({ record, deleted: isRemoved('reply', record.replyId, personId(record)) })
    replies.set(record.threadId, list)
  }

  const versions = new Map<string, SkillRecord[]>()
  for (const record of skillRecords.filter(writes)) versions.set(record.skillId, [...versions.get(record.skillId) ?? [], record])
  const skills: LibraryIndex['skills'] = new Map()
  for (const [id, list] of versions) {
    const claim = list.filter(record => record.rev === 1).sort((a, b) => a.createdAt - b.createdAt || compareStrings(a.signature, b.signature))[0]
    if (!claim || isRemoved('skill', id, personId(claim))) continue
    skills.set(id, list.reduce((latest, record) => personId(record) === personId(claim) && record.createdAt === claim.createdAt
      && groupIdOf(record) === groupIdOf(claim)
      && (record.updatedAt - latest.updatedAt || record.rev - latest.rev || compareStrings(record.signature, latest.signature)) > 0 ? record : latest, claim))
  }

  const votes: LibraryIndex['votes'] = new Map()
  const downloads: LibraryIndex['downloads'] = new Map()
  const pinned: LibraryIndex['pinned'] = new Set()
  for (const record of marks.values()) {
    const person = personId(record)
    const target = record.mark === 'download' ? skills.get(record.id) : threads.get(record.id)
    if (!record.active || !target || !roles.get(person)) continue
    const scope = groupIdOf(target)
    if (scope !== undefined && !inScope({ roles, groups }, scope, person)) continue
    if (record.mark === 'vote') addTo(votes, record.id, person)
    else if (record.mark === 'download') addTo(downloads, record.id, person)
    else if (roles.get(person) === 'admin' || scope !== undefined && groups.get(scope)?.owner === person) pinned.add(record.id)
  }

  const devices: LibraryIndex['devices'] = new Map()
  for (const [leaf, record] of keys) {
    const person = personId(record)
    // A device that only spoke for its owner through a delegation stops receiving keys when that expires.
    if (!roles.get(person) || person !== leaf && !verifyDelegationSync(record.delegation, leaf, now)) continue
    const own = devices.get(person) ?? new Map<string, string>()
    own.set(leaf, record.key)
    devices.set(person, own)
  }
  return { threads, replies, skills, votes, downloads, pinned, devices, grants }
}

import type { Catalog } from '../catalogStore'
import { inScope, staysWithin } from '../scope'
import { personId } from '../wires'
import type { LibraryItem, ReplyBody, SkillBody, ThreadBody, ThreadKind } from '../wires'
import { groupIdOf } from './index'
import type { LibraryIndex, ReplyRecord, SkillRecord, ThreadRecord } from './index'

export type ReplyView = {
  id: string
  /** Position in the thread; the thread itself is 1. */
  number: number
  author: string; createdAt: number; text: string
  refs: ReadonlyMap<number, string>
  agent: boolean; deleted: boolean
}
export type ThreadView = {
  id: string; author: string; createdAt: number; kind: ThreadKind; title: string; text: string
  projectId?: string
  /** The group it is limited to, or `MEMBERS_SCOPE` for all approved members. Absent when public. */
  groupId?: string
  agent: boolean; pinned: boolean; votes: number; voted: boolean
  replies: ReplyView[]
  /** Replies that are not deleted. */
  replyCount: number
  lastAt: number; lastBy: string
}
export type SkillView = {
  id: string; author: string; name: string; description: string; version: string; updatedAt: number; size: number
  projectId?: string; threadId?: string; groupId?: string; downloads: number
}
export type LibraryView = {
  /** Pinned first, then by the latest activity. */
  threads: ThreadView[]
  skills: SkillView[]
  /** Limited records the viewer may read whose key has not reached this device yet, by `groupId`. */
  waiting: ReadonlyMap<string, number>
}
export type Bodies = {
  /** The readable body of a record; `undefined` while its key is missing. */
  thread(record: ThreadRecord): ThreadBody | undefined
  reply(record: ReplyRecord): ReplyBody | undefined
  skill(record: SkillRecord): SkillBody | undefined
}
export const itemKey = (item: LibraryItem, id: string) => `${item} ${id}`

export function viewLibrary(index: LibraryIndex, catalog: Pick<Catalog, 'roles' | 'groups' | 'projects'>, self: string, bodies: Bodies): LibraryView {
  const waiting = new Map<string, number>()
  const wait = (groupId: string | undefined) => { if (groupId !== undefined) waiting.set(groupId, (waiting.get(groupId) ?? 0) + 1) }
  // A key that is still on this device must not keep posts open after leaving a group or losing approval.
  const reads = (groupId: string | undefined) => groupId === undefined || inScope(catalog, groupId, self)
  const live = (projectId: string | undefined) => projectId !== undefined && catalog.projects.has(projectId) ? projectId : undefined

  const threads: ThreadView[] = []
  for (const [id, record] of index.threads) {
    const groupId = groupIdOf(record)
    if (!reads(groupId)) continue
    const body = bodies.thread(record)
    if (!body) { wait(groupId); continue }
    const replies: ReplyView[] = []
    for (const { record: reply, deleted } of index.replies.get(id) ?? []) {
      const content = bodies.reply(reply)
      if (!content && !deleted) wait(groupId)
      // Keep the number even when the text is missing, so references stay on the right reply.
      replies.push({ id: reply.replyId, number: replies.length + 2, author: personId(reply), createdAt: reply.createdAt,
        text: deleted ? '' : content?.text ?? '', refs: new Map(content && !deleted ? content.refs?.map(ref => [ref.n, ref.id]) : []),
        agent: content?.agent === true, deleted: deleted || !content })
    }
    const shown = replies.filter(reply => !reply.deleted)
    const last = shown.at(-1)
    const author = personId(record)
    threads.push({ id, author, createdAt: record.createdAt, kind: body.kind, title: body.title, text: body.text,
      projectId: live(body.projectId), groupId, agent: body.agent === true, pinned: index.pinned.has(id),
      votes: index.votes.get(id)?.size ?? 0, voted: !!index.votes.get(id)?.has(self), replies, replyCount: shown.length,
      lastAt: last?.createdAt ?? record.createdAt, lastBy: last?.author ?? author })
  }
  threads.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastAt - a.lastAt || (a.id < b.id ? -1 : 1))

  const skills: SkillView[] = []
  for (const [id, record] of index.skills) {
    const groupId = groupIdOf(record)
    if (!reads(groupId)) continue
    const body = bodies.skill(record)
    if (!body) { wait(groupId); continue }
    const source = body.threadId === undefined ? undefined : index.threads.get(body.threadId)
    // A skill made from a limited thread never reaches more people than the thread.
    if (source && !staysWithin(groupIdOf(source), groupId)) continue
    skills.push({ id, author: personId(record), name: body.name, description: body.description, version: body.version,
      updatedAt: record.updatedAt, size: body.size, projectId: live(body.projectId), threadId: source && body.threadId, groupId,
      downloads: index.downloads.get(id)?.size ?? 0 })
  }
  skills.sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1))
  return { threads, skills, waiting }
}

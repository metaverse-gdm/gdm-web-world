import type { Catalog } from './catalogStore'
import { DAY_MS } from './delegation'
import { compareStrings } from './wireSign'
import { listMembers } from './identity'
import { personId } from './wires'

export type Activity = 'developing' | 'published' | 'reviewing' | 'idle'
export type MemberActivity = { did: string; lastActiveAt: number; activity: Activity }
const priority: Record<Activity, number> = { developing: 3, published: 2, reviewing: 1, idle: 0 }

/** Latest visible signed action for each currently approved person. */
export function memberActivities(catalog: Catalog, now: number): MemberActivity[] {
  const members = new Map<string, MemberActivity>()
  const approved = listMembers(catalog)
  for (const { did } of approved) members.set(did, { did, lastActiveAt: 0, activity: 'idle' })
  function record(did: string, at: number, activity: Activity = 'idle') {
    const member = members.get(did)
    if (member && (at > member.lastActiveAt || at === member.lastActiveAt && priority[activity] > priority[member.activity])) {
      member.lastActiveAt = at
      member.activity = activity
    }
  }
  for (const project of catalog.projects.values()) {
    const actor = personId(project)
    if (!members.has(actor)) continue
    const { updatedAt, createdAt, projectId } = project
    record(actor, updatedAt, now - updatedAt <= 7 * DAY_MS ? updatedAt > createdAt ? 'developing' : 'published' : 'idle')
    for (const review of catalog.reviews.get(projectId) ?? []) {
      record(personId(review), review.updatedAt, now - review.updatedAt <= 3 * DAY_MS ? 'reviewing' : 'idle')
    }
    for (const records of catalog.reactions.get(projectId)?.byAuthor.values() ?? []) {
      for (const reaction of records.values()) record(personId(reaction), reaction.updatedAt)
    }
  }
  for (const { did, profile } of approved) if (profile) record(did, profile.updatedAt)
  for (const group of catalog.groups.values()) record(group.owner, group.record.updatedAt)
  for (const membership of catalog.groupMemberships.values()) record(personId(membership), membership.updatedAt)
  return [...members.values()].sort((a, b) => b.lastActiveAt - a.lastActiveAt || compareStrings(a.did, b.did))
}

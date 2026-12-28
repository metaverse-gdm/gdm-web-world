import { listedProjects } from './adultContent'
import type { AdultSettings } from './adultContent'
import type { Catalog } from './catalogStore'
import { searchProjects } from './projectSearch'
import { personId } from './wires'
import type { ProjectRecord } from './wires'

export const NEXT_FEEDBACK_LIMIT = 3

/** Everyone who has a message or an active reaction on a work. */
function responders(catalog: Catalog, projectId: string) {
  const people = new Set(catalog.reviews.get(projectId)?.map(personId))
  // A limited message counts even while its key has not reached this device.
  for (const review of catalog.sealed?.reviews ?? []) if (review.projectId === projectId) people.add(personId(review))
  for (const [person, records] of catalog.reactions.get(projectId)?.byAuthor ?? []) {
    if ([...records.values()].some(record => record.active)) people.add(person)
  }
  return people
}

/**
 * Whether nobody outside the author's circles has responded, as far as this device knows.
 * The author and people who joined a group with them do not count, as in the feedback reach metric.
 */
export function awaitsFeedback(catalog: Catalog, project: ProjectRecord) {
  const author = personId(project)
  const circle = new Set([author])
  for (const { members } of catalog.groups.values()) if (members.includes(author)) members.forEach(did => circle.add(did))
  return [...responders(catalog, project.projectId)].every(person => circle.has(person))
}

/**
 * Recent works by others that still await a response, newest first. Works the viewer has responded to are left out.
 * `catalog.projects` only holds works this viewer can read, so limited works of other circles never appear.
 */
export function worksAwaitingFeedback(catalog: Catalog, { self, sentTo, recentAt, adult }: {
  self: string
  /** The work the viewer has just written to. */
  sentTo: string
  recentAt: number; adult: AdultSettings
}) {
  return searchProjects(listedProjects(catalog.projects.values(), adult), { recentAt, sort: 'createdAt' })
    .filter(project => project.projectId !== sentTo && personId(project) !== self
      && awaitsFeedback(catalog, project) && !responders(catalog, project.projectId).has(self))
    .slice(0, NEXT_FEEDBACK_LIMIT)
}

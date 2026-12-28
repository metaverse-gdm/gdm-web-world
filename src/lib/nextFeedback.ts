import { listedProjects } from './adultContent'
import type { AdultSettings } from './adultContent'
import { projectReactions } from './catalogStore'
import type { Catalog } from './catalogStore'
import { searchProjects } from './projectSearch'
import { personId } from './wires'

export const NEXT_FEEDBACK_LIMIT = 3

/**
 * Recent works by others that nobody has responded to yet, newest first.
 * `catalog.projects` only holds works this viewer can read, so limited works of other circles never appear.
 */
export function worksAwaitingFeedback(catalog: Catalog, { self, sentTo, recentAt, adult }: {
  self: string
  /** The work the viewer has just written to. */
  sentTo: string
  recentAt: number; adult: AdultSettings
}) {
  // A limited message counts even while its key has not reached this device.
  const sealed = new Set(catalog.sealed?.reviews.map(review => review.projectId))
  return searchProjects(listedProjects(catalog.projects.values(), adult), { recentAt, sort: 'createdAt' })
    .filter(project => project.projectId !== sentTo && personId(project) !== self
      && !catalog.reviews.get(project.projectId)?.length && !sealed.has(project.projectId)
      && !projectReactions(catalog, project.projectId, self).length)
    .slice(0, NEXT_FEEDBACK_LIMIT)
}

import { listedFor } from './adultContent'
import type { AdultSettings } from './adultContent'
import type { Catalog } from './catalogStore'
import { compareStrings } from './wireSign'
import { personId } from './wires'

type EventBase = { at: number; actor: string; mine?: true }
export type GardenEvent = EventBase & (
  | { type: 'project.published' | 'project.updated'; projectId: string }
  | { type: 'review.added'; projectId: string; reviewId: string }
  | { type: 'reaction.added'; projectId: string; emoji: string }
  | { type: 'member.joined' }
  | { type: 'standin.note'; noteSignature: string; text: string; projectId?: string }
)
/** `adult` defaults to the safe setting: events about adult works stay out of the feed and its narration. */
export type GardenFeedOptions = { since?: number; viewerDid?: string; limit?: number; adult?: AdultSettings }
const defaultAdult: AdultSettings = { confirmed: false, mode: 'hide' }

/** Identifies an action regardless of its signed time, so edits and repeated reactions keep their key. */
export const gardenEventKey = (event: GardenEvent) => [
  event.type, event.actor, 'projectId' in event ? event.projectId : '',
  'reviewId' in event ? event.reviewId : 'emoji' in event ? event.emoji : 'noteSignature' in event ? event.noteSignature : '',
].join(' ')

/** Current visible actions, not a replay of superseded revisions or removals.
 * The lower time bound is exclusive. */
export function gardenEvents(catalog: Catalog, { since, viewerDid, limit, adult = defaultAdult }: GardenFeedOptions = {}): GardenEvent[] {
  const events: GardenEvent[] = []
  function add(event: GardenEvent) {
    if (event.actor !== viewerDid && catalog.roles.get(event.actor) && (since === undefined || event.at > since)) events.push(event)
  }
  const listedWork = (projectId: string) => {
    const project = catalog.projects.get(projectId)
    return !!project && listedFor(project, adult)
  }
  for (const project of catalog.projects.values()) {
    const actor = personId(project)
    if (!catalog.roles.get(actor) || !listedFor(project, adult)) continue
    const { projectId, createdAt, updatedAt } = project
    add({ type: 'project.published', at: createdAt, actor, projectId })
    if (updatedAt > createdAt) add({ type: 'project.updated', at: updatedAt, actor, projectId })
    const concern = actor === viewerDid ? { mine: true as const } : {}
    for (const review of catalog.reviews.get(projectId) ?? []) {
      add({ type: 'review.added', at: review.createdAt, actor: personId(review), projectId, reviewId: review.reviewId, ...concern })
    }
    for (const records of catalog.reactions.get(projectId)?.byAuthor.values() ?? []) {
      for (const reaction of records.values()) {
        if (reaction.active) add({ type: 'reaction.added', at: reaction.updatedAt, actor: personId(reaction), projectId, emoji: reaction.emoji, ...concern })
      }
    }
  }
  for (const [actor, at] of catalog.approvedAt) add({ type: 'member.joined', at, actor })
  if (viewerDid && catalog.roles.get(viewerDid)) {
    for (const note of catalog.standinNotes.get(viewerDid) ?? []) {
      add({ type: 'standin.note', at: note.createdAt, actor: personId(note), mine: true,
        noteSignature: note.signature, text: note.text,
        ...(note.projectId && listedWork(note.projectId) && { projectId: note.projectId }) })
    }
  }
  events.sort((a, b) => b.at - a.at || compareStrings(gardenEventKey(a), gardenEventKey(b)))
  return limit === undefined ? events : events.slice(0, Math.max(0, limit))
}

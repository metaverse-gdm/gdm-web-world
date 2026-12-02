import type { messages } from '../i18n'
import type { Language } from './languages'
import type { GardenEvent } from './gardenFeed'

type NarrationMessages = Pick<typeof messages[Language], 'garden'>

/** Pass the full (unlimited) new feed for an accurate publication count. */
export function narrate(events: readonly GardenEvent[], messages: NarrationMessages, { firstVisit = false }: { firstVisit?: boolean } = {}): string {
  const t = messages.garden.narration
  if (firstVisit) return t.welcome
  if (events.some(event => event.type === 'standin.note')) return t.noteMine
  if (events.some(event => event.mine && event.type === 'review.added')) return t.reviewMine
  if (events.some(event => event.mine && event.type === 'reaction.added')) return t.reactionMine
  const count = events.filter(event => event.type === 'project.published').length
  if (count) return t.projects(count)
  return events.length ? t.active : t.quiet
}

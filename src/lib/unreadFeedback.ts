import type { AdultSettings } from './adultContent'
import type { Catalog } from './catalogStore'
import { gardenEventKey, gardenEvents } from './gardenFeed'
import type { GardenEvent } from './gardenFeed'

const KEY = 'gdm-world:confirmed-feedback:v1'
export type FeedbackEvent = Extract<GardenEvent, { type: 'review.added' | 'reaction.added' }>
/** Confirmed feedback per local identity. Stays on this device: never published, never put in a vault. */
type Confirmed = Record<string, string[]>
const listeners = new Set<() => void>()
let confirmed: Confirmed = {}
// The stored text `confirmed` came from. A failed write leaves it behind, so the live state survives.
let storedText: string | null = null

function read(): Confirmed {
  try {
    const text = localStorage.getItem(KEY)
    if (text === storedText) return confirmed
    storedText = text
    const raw: unknown = JSON.parse(text ?? '{}')
    confirmed = typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, string[]] =>
        Array.isArray(entry[1]) && entry[1].every(key => typeof key === 'string')))
      : {}
  } catch (error) {
    // Unreadable content counts as nothing confirmed; unavailable storage keeps the live state.
    if (error instanceof SyntaxError) confirmed = {}
  }
  return confirmed
}

/**
 * Feedback on the viewer's own works that was not confirmed on this device, newest first.
 * It depends on neither the previous visit nor signed times, so records that sync late are included.
 * Withdrawn feedback is no longer in the catalog and drops out by itself.
 */
export function unreadFeedback(catalog: Catalog, viewerDid: string, adult?: AdultSettings): FeedbackEvent[] {
  const events = gardenEvents(catalog, { viewerDid, adult }).filter((event): event is FeedbackEvent =>
    !!event.mine && (event.type === 'review.added' || event.type === 'reaction.added'))
  if (!events.length) return events
  const seen = new Set(read()[viewerDid])
  return events.filter(event => !seen.has(gardenEventKey(event)))
}

/** Pass only what the viewer was actually shown. */
export function confirmFeedback(viewerDid: string, events: readonly FeedbackEvent[]) {
  if (!events.length) return
  // Reading first keeps what other tabs confirmed. Keys are not pruned when a record is missing:
  // it may only be waiting to sync again.
  const current = read()
  confirmed = { ...current, [viewerDid]: [...new Set([...current[viewerDid] ?? [], ...events.map(gardenEventKey)])] }
  try {
    const text = JSON.stringify(confirmed)
    localStorage.setItem(KEY, text)
    storedText = text
  } catch { /* Kept for this visit. */ }
  for (const callback of listeners) callback()
}

export function subscribeConfirmedFeedback(callback: () => void) {
  listeners.add(callback)
  const changed = (event: StorageEvent) => { if (event.key === KEY || event.key === null) callback() }
  window.addEventListener('storage', changed)
  return () => {
    listeners.delete(callback)
    window.removeEventListener('storage', changed)
  }
}

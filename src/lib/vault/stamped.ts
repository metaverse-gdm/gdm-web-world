import { compareStrings, stableStringify } from '../wireSign'

/** A value with the time it was changed; `null` records a removal. */
export type Stamped = { at: number; value: unknown }
export type StampedMap = Record<string, Stamped>
/** Long enough for a device that stays offline for months. */
const REMOVAL_TTL_MS = 180 * 86_400_000

const newer = (a: Stamped, b: Stamped) =>
  (a.at - b.at || compareStrings(stableStringify(a.value), stableStringify(b.value))) >= 0 ? a : b
const sorted = (entries: Map<string, Stamped>): StampedMap =>
  Object.fromEntries([...entries].sort(([a], [b]) => compareStrings(a, b)))

export function mergeStamped(a: StampedMap, b: StampedMap): StampedMap {
  const merged = new Map(Object.entries(a))
  for (const [key, entry] of Object.entries(b)) {
    const known = merged.get(key)
    merged.set(key, known ? newer(known, entry) : entry)
  }
  return sorted(merged)
}

/**
 * Stamps what changed since `previous`. Data from before the first sync keeps its own time (or the
 * oldest one), so it is added to the vault without overriding changes made on another device.
 */
export function stampChanges(previous: StampedMap | undefined, current: ReadonlyMap<string, { value: unknown; since?: number }>,
  removable: (key: string) => boolean, now = Date.now()): StampedMap {
  const next = new Map<string, Stamped>()
  for (const [key, entry] of Object.entries(previous ?? {})) {
    if (current.has(key)) continue
    if (entry.value === null) { if (now - entry.at < REMOVAL_TTL_MS) next.set(key, entry) }
    else next.set(key, removable(key) ? { at: Math.max(now, entry.at + 1), value: null } : entry)
  }
  for (const [key, { value, since }] of current) {
    const known = previous?.[key]
    next.set(key, !previous ? { at: since ?? 1, value }
      : known && stableStringify(known.value) === stableStringify(value) ? known
        : { at: Math.max(now, (known?.at ?? 0) + 1), value })
  }
  return sorted(next)
}

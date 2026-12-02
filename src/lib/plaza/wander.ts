export type PlazaPoint = { x: number; z: number }

export const PLAZA_CAP = 40
export const SLOT_SPACING = 3.4
export const WANDER_RADIUS = .85

// A flat plaza needs no terrain search: give each member a separate walking
// cell. Even at the edges of adjacent cells, there is room between billboards.
export const plazaSlots: readonly PlazaPoint[] = Array.from({ length: 49 }, (_, i) => ({
  x: (i % 7 - 3) * SLOT_SPACING, z: (Math.floor(i / 7) - 3) * SLOT_SPACING,
})).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z) || b.z - a.z || a.x - b.x).slice(0, PLAZA_CAP)

/** Seeded FNV/Mulberry generator, also used for the garden decorations. */
export function seededRandom(key: string): () => number {
  let seed = 2166136261
  for (let i = 0; i < key.length; i++) seed = Math.imul(seed ^ key.charCodeAt(i), 16777619)
  return () => {
    let t = seed += 0x6d2b79f5
    t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61)
    return ((t ^ t >>> 14) >>> 0) / 4294967296
  }
}

type Leg = { from: PlazaPoint; to: PlazaPoint; start: number; walk: number; end: number }

/** Seeded tours, varied pauses and eased departures/arrivals. Each cycle
 * returns to its anchor, so arbitrary seeks and cycle boundaries agree. */
export function createWander(seed: string, anchor: PlazaPoint) {
  const random = seededRandom(seed)
  const period = 24 + random() * 16
  const phase = random() * period
  let cycle = NaN, legs: Leg[] = []

  function tour(nextCycle: number) {
    const rnd = seededRandom(seed + ':' + nextCycle)
    const points = [anchor]
    for (let i = 0; i < 3; i++) {
      const angle = rnd() * Math.PI * 2, radius = WANDER_RADIUS * (.4 + .6 * rnd())
      points.push({ x: anchor.x + Math.cos(angle) * radius, z: anchor.z + Math.sin(angle) * radius })
    }
    points.push(anchor)
    const walks = points.slice(1).map((to, i) => 1 + Math.hypot(to.x - points[i].x, to.z - points[i].z) * 3)
    const pauses = walks.map(() => 1 + rnd() * 4)
    const idle = period - walks.reduce((sum, value) => sum + value, 0)
    const weight = pauses.reduce((sum, value) => sum + value, 0)
    let start = 0
    legs = walks.map((walk, i) => {
      const end = start + walk + idle * pauses[i] / weight
      const leg = { from: points[i], to: points[i + 1], start, walk, end }
      start = end
      return leg
    })
    cycle = nextCycle
  }

  return (timeMs: number): PlazaPoint => {
    const time = timeMs / 1000 + phase
    const nextCycle = Math.floor(time / period)
    if (cycle !== nextCycle) tour(nextCycle)
    const elapsed = time - cycle * period
    const leg = legs.find(leg => elapsed < leg.end) ?? legs[legs.length - 1]
    const t = Math.max(0, Math.min(1, (elapsed - leg.start) / leg.walk))
    const f = t * t * (3 - 2 * t)
    return { x: leg.from.x + (leg.to.x - leg.from.x) * f, z: leg.from.z + (leg.to.z - leg.from.z) * f }
  }
}

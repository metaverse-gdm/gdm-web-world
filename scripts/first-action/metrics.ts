export const WINDOW_MS = 7 * 24 * 60 * 60_000

export function rate(numerator: number, denominator: number) {
  return denominator ? numerator / denominator : null
}

export function checkSync(announced: ReadonlySet<string>, records: ReadonlyMap<string, unknown>) {
  const missing = [...announced].filter(key => !records.has(key)).length
  return { announced: announced.size, received: records.size, missing, complete: announced.size > 0 && missing === 0 }
}

type Work = { author: string; createdAt: number; live: boolean; deleted: boolean }
type Response = { projectId: string; actor: string; at: number; admin: boolean; authorized: boolean }
type Period = { asOf: number; from?: number; until?: number }

export function feedbackReach(
  works: ReadonlyMap<string, Work>,
  responses: readonly Response[],
  groups: readonly (readonly string[])[],
  { asOf, from = -Infinity, until = Infinity }: Period,
) {
  const excluded = { outsidePeriod: 0, deleted: 0, unavailable: 0, notYetSevenDays: 0 }
  const eligible = new Map<string, Work>()
  for (const [id, work] of works) {
    if (work.createdAt < from || work.createdAt >= until) excluded.outsidePeriod++
    else if (!work.live && work.deleted) excluded.deleted++
    else if (!work.live) excluded.unavailable++
    else if (work.createdAt + WINDOW_MS > asOf) excluded.notYetSevenDays++
    else eligible.set(id, work)
  }

  const reached = new Set<string>()
  const byAdmin = new Set<string>()
  const byMember = new Set<string>()
  const excludedResponses = { outsideWindow: 0, self: 0, sameGroup: 0, unauthorized: 0 }
  for (const { projectId, actor, at, admin, authorized } of responses) {
    const work = eligible.get(projectId)
    if (!work) continue
    if (at < work.createdAt || at > work.createdAt + WINDOW_MS) excludedResponses.outsideWindow++
    else if (actor === work.author) excludedResponses.self++
    else if (groups.some(group => group.includes(actor) && group.includes(work.author))) excludedResponses.sameGroup++
    else if (!authorized) excludedResponses.unauthorized++
    else {
      reached.add(projectId)
      if (admin) byAdmin.add(projectId)
      else byMember.add(projectId)
    }
  }
  return {
    works: reached.size, of: eligible.size, rate: rate(reached.size, eligible.size),
    withAdmin: byAdmin.size, adminOnly: reached.size - byMember.size, excluded, excludedResponses,
  }
}

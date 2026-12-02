import type { Catalog } from '../catalogStore'
import type { StandInFields } from '../wires'

/** No record means no consent. Source permissions also start off. */
export const defaultStandIn = (): StandInFields => ({
  enabled: false, sources: { works: false, profile: false },
})

export const STANDIN_LIMITS = { maxHistoryTurns: 6, heardChars: 400, replyChars: 160, works: 12 } as const

export function availableStandIn(catalog: Pick<Catalog, 'roles' | 'standins'>, did: string, online: boolean) {
  const record = catalog.standins?.get(did)
  return !online && catalog.roles.get(did) && record?.enabled ? record : undefined
}

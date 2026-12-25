import type { Catalog } from './catalogStore'
import { MEMBERS_SCOPE } from './wires'

/** People who read what is sealed for a scope: all approved members, or the current members of a group. */
export function scopeMembers({ roles, groups }: Pick<Catalog, 'roles' | 'groups'>, scope: string): readonly string[] {
  return scope === MEMBERS_SCOPE ? [...roles].flatMap(([did, role]) => role ? [did] : []) : groups.get(scope)?.members ?? []
}
export const inScope = ({ roles, groups }: Pick<Catalog, 'roles' | 'groups'>, scope: string, did: string) =>
  !!roles.get(did) && (scope === MEMBERS_SCOPE || !!groups.get(scope)?.members.includes(did))
/** Whether everyone in `to` also reads `from`, so that something made from one may go to the other. Without a scope, everyone reads it. */
export const staysWithin = (from: string | undefined, to: string | undefined) =>
  from === undefined || from === to || from === MEMBERS_SCOPE && to !== undefined

import type { GardenMember } from '../../components/GardenMembers'
import type { Catalog } from '../catalogStore'
import { getVrmRef } from '../identity'
import { omitDids } from '../standin/context'
import { availableStandIn } from '../standin/standin'
import { PLAZA_CAP } from './wander'

export type BillboardMember = Pick<GardenMember, 'did' | 'activity' | 'status' | 'presence'> & {
  name: string
  imageCid?: string
  legacyImage?: boolean
  vrmRef?: string
  sha256?: string
  attested?: boolean
  online: boolean
  standIn: boolean
  wandering: boolean
}

/** Only approved identities enter the plaza; prefer people who can interact.
 * Keep identifiers as internal keys/links, never as visible fallback names. */
export function billboardMembers(members: readonly GardenMember[], catalog: Pick<Catalog, 'roles' | 'standins' | 'sharedAvatars'> & Partial<Pick<Catalog, 'avatarBlocks'>>,
  self: string, unnamed: string): BillboardMember[] {
  return members.filter(member => catalog.roles.get(member.did)).map(member => {
    const online = !!member.presence || member.did === self
    const standIn = !!availableStandIn(catalog, member.did, online)
    const name = omitDids(member.name).replaceAll('[redacted]', '').trim() || unnamed
    return {
      did: member.did, name, imageCid: member.profile?.imageCid, legacyImage: member.profile?.legacyImage,
      vrmRef: getVrmRef(member.did, catalog, online, standIn),
      sha256: catalog.sharedAvatars?.get(member.did)?.vrmChecksum,
      attested: catalog.sharedAvatars?.get(member.did)?.attested,
      online, standIn, wandering: online || standIn, activity: member.activity, presence: member.presence,
      status: member.status && { ...member.status, text: member.status.text && omitDids(member.status.text) },
    }
  }).sort((a, b) => Number(b.online) - Number(a.online) || Number(b.standIn) - Number(a.standIn)).slice(0, PLAZA_CAP)
}

import { expect, it } from 'vitest'
import type { GardenMember } from '../../components/GardenMembers'
import type { Catalog } from '../catalogStore'
import type { StandInRecord } from '../wires'
import { billboardMembers } from './members'
import { PLAZA_CAP } from './wander'
import { sealedRef } from '../../test/vrm'

const member = (did: string, name = did, online = false): GardenMember => ({
  did, name, role: 'member', activity: 'idle', lastActiveAt: 0,
  presence: online ? { activity: 'online', since: 0, lastSeen: 0, nodes: new Set() } : undefined,
})
const enabled = { enabled: true } as StandInRecord

it('prioritizes online and consenting offline members, caps the view, and never labels a billboard with a DID', () => {
  const inactive = Array.from({ length: 50 }, (_, i) => member('did:key:idle' + i))
  const online = member('did:key:online', 'Hanako', true)
  const standIn = member('did:key:ai', 'Momo did:key:secret')
  const self = member('did:key:self', 'Self')
  const notApproved = member('did:key:visitor', 'Visitor', true)
  const input = [...inactive, standIn, online, self, notApproved]
  const catalog: Pick<Catalog, 'roles' | 'standins'> = {
    roles: new Map(input.filter(m => m !== notApproved).map(m => [m.did, m.role])),
    standins: new Map([[standIn.did, enabled], [online.did, enabled], [self.did, enabled]]),
  }
  const models = billboardMembers(input, catalog, self.did, 'Unnamed')
  expect(models).toHaveLength(PLAZA_CAP)
  expect(models.slice(0, 3).map(m => [m.did, m.online, m.standIn, m.wandering])).toEqual([
    [online.did, true, false, true], [self.did, true, false, true], [standIn.did, false, true, true],
  ])
  expect(models[2].name).toBe('Momo')
  expect(models[3]).toMatchObject({ name: 'Unnamed', online: false, standIn: false, wandering: false })
  expect(models.some(m => m.did === notApproved.did)).toBe(false)
  expect(models.every(m => !m.name.includes('did:'))).toBe(true)
})

it('retains profile image references and manual status without displaying identifiers, and respects opt-out', () => {
  const m = member('did:key:member', 'Sora')
  m.profile = { did: m.did, displayName: m.name, updatedAt: 1, imageCid: 'profile-image', legacyImage: true }
  m.status = { text: 'Making a game did:key:secret', setAt: 1 }
  const model = billboardMembers([m], {
    roles: new Map([[m.did, 'member']]), standins: new Map([[m.did, { enabled: false } as StandInRecord]]),
    sharedAvatars: new Map([[m.did, { vrmRef: 'vrm-cid' }]]),
  }, 'did:key:other', 'Unnamed')[0]
  expect(model).toMatchObject({ name: 'Sora', imageCid: 'profile-image', legacyImage: true, vrmRef: undefined, standIn: false, wandering: false })
  expect(model.status?.text).toBe('Making a game [redacted]')
})

it('shows remembered VRMs only for enabled offline AI stand-ins, and falls back for either kind of block', () => {
  const m = member('did:key:member', 'Sora')
  const vrmRef = sealedRef('model'), sha256 = 'a'.repeat(64)
  const body = { vrmRef, vrmChecksum: sha256, standinVrm: true, attested: false, remembered: true }
  const catalog = {
    roles: new Map([[m.did, 'member' as const]]), standins: new Map([[m.did, enabled]]),
    sharedAvatars: new Map([[m.did, body]]), avatarBlocks: new Set<string>(),
  }
  const view = () => billboardMembers([m], catalog, 'did:key:other', 'Unnamed')[0]
  expect(view()).toMatchObject({ vrmRef, standIn: true, online: false })
  body.standinVrm = false
  expect(view().vrmRef).toBeUndefined()
  body.standinVrm = true
  catalog.standins.clear()
  expect(view().vrmRef).toBeUndefined()
  catalog.standins.set(m.did, enabled)
  for (const block of ['model', sha256]) {
    catalog.avatarBlocks.add(block)
    expect(view()).toMatchObject({ vrmRef: undefined, standIn: true })
    catalog.avatarBlocks.clear()
  }
  m.presence = member(m.did, m.name, true).presence
  expect(view()).toMatchObject({ vrmRef: undefined, standIn: false, online: true })
  body.remembered = false
  expect(view().vrmRef).toBe(vrmRef)
})

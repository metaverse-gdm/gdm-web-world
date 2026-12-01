import { expect, it } from 'vitest'
import { signEnvelope } from '@tik-choco/mistseed/envelope'
import { buildProfileEnvelope } from '@tik-choco/mistseed/profile'
import { signDelegation } from '@tik-choco/mistai/identity'
import { identities } from '../../test/fixtures'
import { acceptSharedProfile, createSharedProfileStore, parseSharedProfiles, signSharedProfile } from './sharedProfiles'

it('accepts the existing GDM DID keys and mistai delegations without changing identity', async () => {
  const [root, leaf, secondLeaf] = await identities()
  const delegation = await signDelegation(root, leaf.did, { now: Date.now() })
  const first = await signSharedProfile(leaf, root.did, delegation, { displayName: 'Root profile', color: '#aabbcc' })
  expect(first.record).toMatchObject({ person: root.did, leaf: leaf.did, delegated: true,
    envelope: { recordId: root.did, rev: 1 }, body: { displayName: 'Root profile', color: '#aabbcc' } })
  const second = await signSharedProfile(secondLeaf, root.did,
    await signDelegation(root, secondLeaf.did, { now: Date.now() }), { displayName: 'Second device' }, first)
  const store = createSharedProfileStore()
  expect(store.merge([second])).toBe(true)
  expect(store.merge([first, second])).toBe(false)
  expect(store.winner(root.did)).toBe(second)
  expect(store.bodies().get(root.did)).toEqual(second.record.body)
  expect(second.record.envelope.rev).toBe(2)
  expect(second.record.body.color).toBeUndefined()
})

it('preserves the original unknown signed fields through persistence and rejects tampered or ambiguous JSON', async () => {
  const [self] = await identities()
  const envelope = await signEnvelope(self, { kind: 'record', type: 'tc:profile', collection: 'tc:profile',
    recordId: self.did, rev: 1, op: 'put', ts: 25, body: {
      displayName: 'Forward compatible', updatedAt: 25, futureField: 'keep signed',
      links: [{ url: 'https://example.com', futureLabel: 'future' }],
    } })
  const raw = JSON.stringify(envelope, null, 2)
  const tampered = JSON.stringify({ ...envelope, body: { ...envelope.body, futureField: 'changed' } })
  const duplicate = raw.replace('"displayName":', '"displayName":"Other","displayName":')
  const restored = await parseSharedProfiles({ v: 1, records: [tampered, duplicate, raw] })
  expect(restored.records).toHaveLength(1)
  const [profile] = restored.records
  expect(profile.raw).toBe(raw)
  expect(profile.record.envelope.body).toMatchObject({ futureField: 'keep signed' })
  expect(profile.record.body).toEqual({ displayName: 'Forward compatible', updatedAt: 25, links: [{ url: 'https://example.com' }] })
  expect(await acceptSharedProfile(tampered)).toBeUndefined()
  expect(await acceptSharedProfile(duplicate)).toBeUndefined()
})

it('converges by revision, timestamp and digest independent of arrival order', async () => {
  const [self] = await identities()
  const raws = await Promise.all(['One', 'Two', 'Three'].map((displayName, index) => buildProfileEnvelope(self, {
    now: index === 0 ? 1 : 2, body: { displayName },
  })))
  const profiles = await Promise.all(raws.map(async envelope => (await acceptSharedProfile(JSON.stringify(envelope)))!))
  const left = createSharedProfileStore()
  const right = createSharedProfileStore()
  left.merge(profiles)
  right.merge([...profiles].reverse())
  expect(left.winner(self.did)).toEqual(right.winner(self.did))
  expect(left.winner(self.did)?.record.envelope.ts).toBe(2)
})

import { expect, it } from 'vitest'
import { signWireWithDelegation } from '@tik-choco/mistai/identity'
import { buildProfileEnvelope } from '@tik-choco/mistseed/profile'
import { identities, upsert } from '../../test/fixtures'
import { createRecordStore } from '../catalogStore'
import { explicitProjectKind } from '../projectKind'
import { verifyWire } from '../wireSign'
import { makeWire } from '../wires'
import type { CatalogRecord } from '../wires'
import { createCatalogAdapter, parseCatalogSnapshot } from './catalogAdapter'
import { acceptSharedProfile, createSharedProfileStore } from '../identity/sharedProfiles'

it('rejects malformed checkpoint envelopes', () => {
  for (const raw of [null, { v: 2, records: [] }, { v: 1, records: {} }, { v: 1, records: [], extra: 1 }]) {
    expect(() => parseCatalogSnapshot(raw)).toThrow('Invalid catalog checkpoint envelope')
  }
})

it('drops forged signatures, invalid shapes and request records while restoring valid signed records', async () => {
  const [author, peer] = await identities()
  const original = await upsert(author)
  const request = await makeWire(peer, { type: 'gdmw:approval-request', displayName: '申請者', message: '', requestedAt: 25 })
  const malicious = { ...original, title: 'Forged' }
  const another = await upsert(peer, { title: 'Valid second' })
  const profile = await makeWire(author, { type: 'gdmw:profile', displayName: 'Author', updatedAt: 30 })
  const forgedProfile = { ...profile, displayName: 'Forged' }
  expect(parseCatalogSnapshot({ v: 1, records: [malicious, original, original, request, null, another, profile, forgedProfile] }).records)
    .toEqual([original, another, profile].sort((a, b) => a.signature < b.signature ? -1 : 1))
})

it('unions with edits received between the vault snapshot and apply', async () => {
  const [author] = await identities()
  const old = await upsert(author)
  const newer = await upsert(author, { rev: 2, updatedAt: 50 })
  const source = createRecordStore<CatalogRecord>()
  const adapter = createCatalogAdapter(source)
  const snapshot = await adapter.snapshot()
  source.merge([newer])
  await adapter.apply(adapter.merge(snapshot, adapter.parse({ v: 1, records: [old] })))
  expect(source.get()).toHaveLength(2)
  expect(source.get()).toContain(newer)
})

it('restores signed categorized recruiting projects alongside legacy records', async () => {
  const [author] = await identities()
  const old = await upsert(author)
  const recruiting = await upsert(author, { rev: 2, updatedAt: 50, kind: 'art', recruitment: { roles: ['graphics'], description: 'Join us' } })
  const records = parseCatalogSnapshot(JSON.parse(JSON.stringify({ v: 1, records: [old, recruiting] }))).records
  expect(records).toHaveLength(2)
  expect(records).toContainEqual(old)
  expect(records).toContainEqual(recruiting)
})

it('retains future signed category values in vault snapshots without interpreting them', async () => {
  const [author] = await identities()
  const project = await upsert(author)
  const future = await signWireWithDelegation({ ...project, kind: 'future-category' }, author)
  const [record] = parseCatalogSnapshot(JSON.parse(JSON.stringify({ v: 1, records: [future] }))).records
  expect(record).toEqual(future)
  expect(verifyWire(record)).toBe(true)
  if (record.type !== 'gdmw:project-upsert') throw new Error('Expected project')
  expect(explicitProjectKind(record)).toBeUndefined()
})

it('keeps v1 checkpoints readable by old peers and restores only verified v2 profile candidates', async () => {
  const [author] = await identities()
  const legacy = await makeWire(author, { type: 'gdmw:profile', displayName: 'Legacy', updatedAt: 10 })
  const profile = await buildProfileEnvelope(author, { body: { displayName: 'Shared', color: '#112233' }, now: 20 })
  const raw = JSON.stringify(profile, null, 2)
  const forged = JSON.stringify({ ...profile, body: { displayName: 'Forged', updatedAt: 20 } })
  const catalog = createRecordStore<CatalogRecord>()
  const shared = createSharedProfileStore()
  const adapter = createCatalogAdapter(catalog, Promise.resolve(), {
    ready: Promise.resolve(), snapshot: () => shared.get().map(record => record.raw), subscribe: shared.subscribe,
    async receiveMany(raws) {
      for (const raw of raws) {
        const record = await acceptSharedProfile(raw)
        if (record) shared.merge([record])
      }
    },
  })
  const mixed = { v: 1, records: [legacy, raw, forged, 'x'.repeat(7801)] }
  // The old parser skipped unrecognized individual entries rather than rejecting the whole backup.
  expect(parseCatalogSnapshot(mixed).records).toEqual([legacy])
  const restored = adapter.parse(mixed)
  await adapter.apply(adapter.merge(await adapter.snapshot(), restored))
  expect(catalog.get()).toEqual([legacy])
  expect(shared.winner(author.did)?.record.body).toEqual({ displayName: 'Shared', color: '#112233', updatedAt: 20 })
  expect((await adapter.snapshot()).records).toEqual([legacy, raw])
})

it('restores and re-saves a checkpoint containing only legacy signed objects', async () => {
  const [author] = await identities()
  const project = await upsert(author)
  const profile = await makeWire(author, { type: 'gdmw:profile', displayName: 'Legacy', updatedAt: 10 })
  const checkpoint = JSON.stringify({ v: 1, records: [project, profile] })
  const catalog = createRecordStore<CatalogRecord>()
  const adapter = createCatalogAdapter(catalog)

  await adapter.apply(adapter.parse(JSON.parse(checkpoint)))
  const edit = await upsert(author, { rev: 2, updatedAt: 50 })
  catalog.merge([edit])

  const saved = JSON.stringify(await adapter.snapshot())
  const freshCatalog = createRecordStore<CatalogRecord>()
  const freshAdapter = createCatalogAdapter(freshCatalog)
  await freshAdapter.apply(freshAdapter.parse(JSON.parse(saved)))

  expect(freshCatalog.get()).toHaveLength(3)
  expect(freshCatalog.get()).toEqual(expect.arrayContaining([project, profile, edit]))
  expect(freshCatalog.get().every(verifyWire)).toBe(true)
})

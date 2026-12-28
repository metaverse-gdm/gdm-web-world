import { beforeAll, expect, it } from 'vitest'
import type { DidIdentity } from '../crypto/didIdentity'
import { approve, identities, PROJECT_ID, upsert } from '../test/fixtures'
import { deriveCatalog } from './catalogStore'
import { awaitsFeedback } from './nextFeedback'
import { makeWire, MEMBERS_SCOPE } from './wires'
import type { CatalogRecord, ProjectRecord } from './wires'

const GROUP = '7f1b1a3e-6f5b-4c0e-9d43-0f6f0a1f3a10'
let root: DidIdentity, author: DidIdentity, partner: DidIdentity, invited: DidIdentity, outsider: DidIdentity
let base: CatalogRecord[]
let project: ProjectRecord

beforeAll(async () => {
  [root, author, partner, invited, outsider] = await identities()
  project = await upsert(author)
  base = [project, ...await Promise.all([author, partner, invited, outsider].map(person => approve(root, person, 'member', 1))),
    await makeWire(author, { type: 'gdmw:group-upsert', groupId: GROUP, name: 'Moon', members: [author.did, partner.did, invited.did], createdAt: 2, updatedAt: 2, rev: 1 }),
    await makeWire(partner, { type: 'gdmw:group-membership', groupId: GROUP, joined: true, updatedAt: 3 })]
})

const review = (by: DidIdentity, reviewId: string = crypto.randomUUID()) =>
  makeWire(by, { type: 'gdmw:review', projectId: PROJECT_ID, reviewId, text: 'Nice', createdAt: 30, updatedAt: 30 })
const react = (by: DidIdentity, active = true, updatedAt = 30) =>
  makeWire(by, { type: 'gdmw:reaction', projectId: PROJECT_ID, emoji: '🔥', active, updatedAt })
const waits = (...records: CatalogRecord[]) => awaitsFeedback(deriveCatalog([...base, ...records], [root.did], 100), project)

it('does not count the author or people who joined a group with them', async () => {
  expect(waits()).toBe(true)
  expect(waits(await review(author), await react(author), await review(partner), await react(partner))).toBe(true)
})

it('counts a message or a reaction from anyone else, including people only invited and administrators', async () => {
  for (const person of [outsider, invited, root]) {
    expect(waits(await review(person))).toBe(false)
    expect(waits(await react(person))).toBe(false)
  }
  expect(waits(await react(partner), await react(outsider))).toBe(false)
})

it('waits again once a response is withdrawn', async () => {
  expect(waits(await react(outsider), await react(outsider, false, 31))).toBe(true)
  const reviewId = crypto.randomUUID()
  expect(waits(await review(outsider, reviewId),
    await makeWire(outsider, { type: 'gdmw:review-delete', projectId: PROJECT_ID, reviewId, author: outsider.did, deletedAt: 31 }))).toBe(true)
})

it('counts a limited message that cannot be opened yet by who wrote it', async () => {
  const locked = (by: DidIdentity) => makeWire(by, { type: 'gdmw:review-sealed', projectId: PROJECT_ID, reviewId: crypto.randomUUID(), createdAt: 30, updatedAt: 30,
    sealed: { groupId: MEMBERS_SCOPE, keyId: 'a'.repeat(32), iv: 'A'.repeat(16), data: 'A'.repeat(32) } })
  expect(waits(await locked(outsider))).toBe(false)
  expect(waits(await locked(partner))).toBe(true)
})

import { expect, it } from 'vitest'
import { approve, identities, PROJECT_ID, revoke, upsert } from '../test/fixtures'
import { deriveCatalog } from './catalogStore'
import { gardenEvents } from './gardenFeed'
import { makeWire } from './wires'

it('derives visible publications, latest updates, reviews, reactions and effective member approvals', async () => {
  const [root, viewer, author, reviewer, stranger] = await identities()
  const otherId = crypto.randomUUID()
  const hiddenId = crypto.randomUUID()
  const deletedId = crypto.randomUUID()
  const reviewId = crypto.randomUUID()
  const removedReview = crypto.randomUUID()
  const catalog = deriveCatalog(await Promise.all([
    approve(root, viewer, 'member', 5),
    approve(root, author, 'member', 10),
    approve(root, reviewer, 'member', 15),
    approve(root, stranger, 'member', 16),
    revoke(root, stranger, 90),
    upsert(viewer),
    upsert(author, { projectId: otherId, createdAt: 25, updatedAt: 25 }),
    upsert(author, { projectId: otherId, createdAt: 25, updatedAt: 30, rev: 2 }),
    upsert(author, { projectId: otherId, createdAt: 25, updatedAt: 40, rev: 3 }),
    upsert(stranger, { projectId: hiddenId, createdAt: 33, updatedAt: 33 }),
    upsert(author, { projectId: deletedId, createdAt: 35, updatedAt: 35 }),
    makeWire(author, { type: 'gdmw:project-delete', projectId: deletedId, deletedAt: 80 }),
    makeWire(reviewer, { type: 'gdmw:review', projectId: PROJECT_ID, reviewId, text: 'Nice!', createdAt: 50, updatedAt: 60 }),
    makeWire(reviewer, { type: 'gdmw:review', projectId: otherId, reviewId: removedReview, text: 'Removed', createdAt: 51, updatedAt: 51 }),
    makeWire(reviewer, { type: 'gdmw:review-delete', projectId: otherId, reviewId: removedReview, author: reviewer.did, deletedAt: 70 }),
    makeWire(reviewer, { type: 'gdmw:reaction', projectId: PROJECT_ID, emoji: '👍', active: true, updatedAt: 55 }),
    makeWire(reviewer, { type: 'gdmw:reaction', projectId: otherId, emoji: '👍', active: true, updatedAt: 56 }),
    makeWire(reviewer, { type: 'gdmw:reaction', projectId: otherId, emoji: '👍', active: false, updatedAt: 61 }),
    makeWire(viewer, { type: 'gdmw:reaction', projectId: otherId, emoji: '👍', active: true, updatedAt: 65 }),
    makeWire(reviewer, { type: 'gdmw:reaction', projectId: deletedId, emoji: '👍', active: true, updatedAt: 66 }),
    makeWire(stranger, { type: 'gdmw:reaction', projectId: otherId, emoji: '👍', active: true, updatedAt: 67 }),
  ]), [root.did], 100)
  const expected = [
    { type: 'reaction.added', at: 55, actor: reviewer.did, projectId: PROJECT_ID, emoji: '👍', mine: true },
    { type: 'review.added', at: 50, actor: reviewer.did, projectId: PROJECT_ID, reviewId, mine: true },
    { type: 'project.updated', at: 40, actor: author.did, projectId: otherId },
    { type: 'project.published', at: 25, actor: author.did, projectId: otherId },
    { type: 'member.joined', at: 15, actor: reviewer.did },
    { type: 'member.joined', at: 10, actor: author.did },
  ]
  expect(gardenEvents(catalog, { viewerDid: viewer.did })).toEqual(expected)
  expect(gardenEvents(catalog, { viewerDid: viewer.did, since: 25 })).toEqual(expected.slice(0, 3))
  expect(gardenEvents(catalog, { viewerDid: viewer.did, limit: 2 })).toEqual(expected.slice(0, 2))
  expect(gardenEvents(catalog, { limit: 0 })).toEqual([])
  expect(gardenEvents(catalog)).toContainEqual({ type: 'project.published', at: 20, actor: viewer.did, projectId: PROJECT_ID })
  expect(gardenEvents(catalog)).toContainEqual({ type: 'reaction.added', at: 65, actor: viewer.did, projectId: otherId, emoji: '👍' })
})

it('uses only rooted, effective approvals; ties have a deterministic order', async () => {
  const [root, author, reviewer, stranger] = await identities()
  const records = await Promise.all([
    approve(root, author, 'member', 20),
    approve(root, reviewer, 'member', 20),
    approve(stranger, author, 'admin', 40),
    approve(stranger, stranger, 'member', 30),
  ])
  const catalog = deriveCatalog(records, [root.did], 100)
  const events = gardenEvents(catalog)
  expect(events).toEqual([author.did, reviewer.did].sort().map(actor => ({ type: 'member.joined', actor, at: 20 })))
  expect(gardenEvents(deriveCatalog([...records].reverse(), [root.did], 100))).toEqual(events)
})

it('keeps events about adult works out of the feed unless the viewer chose to see them', async () => {
  const [root, viewer, author, reviewer] = await identities()
  const adultId = crypto.randomUUID()
  const ownId = crypto.randomUUID()
  const catalog = deriveCatalog(await Promise.all([
    approve(root, viewer, 'member', 5),
    approve(root, author, 'member', 10),
    approve(root, reviewer, 'member', 15),
    upsert(author, { projectId: adultId, title: 'Mature', createdAt: 25, updatedAt: 40, contentRating: 'adult' }),
    upsert(viewer, { projectId: ownId, title: 'Mine', createdAt: 26, updatedAt: 26, contentRating: 'adult' }),
    makeWire(reviewer, { type: 'gdmw:review', projectId: adultId, reviewId: crypto.randomUUID(), text: 'Hmm', createdAt: 50, updatedAt: 50 }),
    makeWire(reviewer, { type: 'gdmw:reaction', projectId: adultId, emoji: '👍', active: true, updatedAt: 55 }),
    makeWire(reviewer, { type: 'gdmw:standin-note', subject: viewer.did, text: 'Hi', projectId: ownId, createdAt: 60 }),
  ]), [root.did], 100)
  type Setting = { confirmed: boolean; mode: 'hide' | 'blur' | 'show' }
  const events = (adult?: Setting) => gardenEvents(catalog, { viewerDid: viewer.did, adult })
  const about = (projectId: string, adult?: Setting) =>
    events(adult).filter(event => 'projectId' in event && event.projectId === projectId).map(event => event.type).sort()
  // Hidden by default, and for a mode that was never confirmed.
  for (const adult of [undefined, { confirmed: false, mode: 'show' }, { confirmed: true, mode: 'hide' }] as const) {
    expect(about(adultId, adult)).toEqual([])
    expect(about(ownId, adult)).toEqual([])
    // The note itself stays, without a link to the adult work.
    expect(events(adult).find(event => event.type === 'standin.note')).not.toHaveProperty('projectId')
  }
  for (const mode of ['blur', 'show'] as const) {
    expect(about(adultId, { confirmed: true, mode })).toEqual(['project.published', 'project.updated', 'reaction.added', 'review.added'])
    expect(events({ confirmed: true, mode }).find(event => event.type === 'standin.note')).toHaveProperty('projectId', ownId)
  }
})

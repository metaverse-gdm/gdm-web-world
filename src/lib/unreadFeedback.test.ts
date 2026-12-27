import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { approve, identities, PROJECT_ID, upsert } from '../test/fixtures'
import { deriveCatalog } from './catalogStore'
import { confirmFeedback, subscribeConfirmedFeedback, unreadFeedback } from './unreadFeedback'
import { makeWire } from './wires'
import type { CatalogRecord } from './wires'

const KEY = 'gdm-world:confirmed-feedback:v1'
beforeEach(() => localStorage.clear())
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear() })

async function setup() {
  const [author, reviewer, other] = await identities()
  const otherWork = crypto.randomUUID()
  const reviewId = crypto.randomUUID()
  const base = await Promise.all([
    approve(author, reviewer, 'member', 5), approve(author, other, 'member', 5),
    upsert(author), upsert(other, { projectId: otherWork, createdAt: 21, updatedAt: 21 }),
    makeWire(reviewer, { type: 'gdmw:review', projectId: otherWork, reviewId: crypto.randomUUID(), text: 'Not mine', createdAt: 30, updatedAt: 30 }),
    makeWire(author, { type: 'gdmw:reaction', projectId: PROJECT_ID, emoji: '👍', active: true, updatedAt: 31 }),
  ])
  const review = await makeWire(reviewer, { type: 'gdmw:review', projectId: PROJECT_ID, reviewId, text: 'Nice!', createdAt: 40, updatedAt: 40 })
  const react = (emoji: string, active: boolean, updatedAt: number) =>
    makeWire(reviewer, { type: 'gdmw:reaction', projectId: PROJECT_ID, emoji, active, updatedAt })
  const unread = (...records: CatalogRecord[]) => unreadFeedback(deriveCatalog([...base, ...records], [author.did], 100), author.did)
  return { author, reviewer, reviewId, review, react, unread }
}

it('lists only others’ feedback on the viewer’s own works', async () => {
  const { unread, review, react, reviewer } = await setup()
  expect(unread()).toEqual([])
  expect(unread(review, await react('🎉', true, 50)).map(event => [event.type, event.actor])).toEqual([
    ['reaction.added', reviewer.did], ['review.added', reviewer.did],
  ])
})

it('keeps feedback that syncs after newer feedback was confirmed', async () => {
  const { author, unread, review, react } = await setup()
  const newer = await react('🎉', true, 60)
  confirmFeedback(author.did, unread(newer))
  expect(unread(newer)).toEqual([])
  expect(unread(newer, review)).toMatchObject([{ type: 'review.added', at: 40 }])
})

it('keeps confirmed feedback confirmed after edits, repeats and incomplete syncs', async () => {
  const { author, reviewer, reviewId, unread, review, react } = await setup()
  const reaction = await react('🎉', true, 50)
  confirmFeedback(author.did, unread(review, reaction))
  const edited = await makeWire(reviewer, { type: 'gdmw:review', projectId: PROJECT_ID, reviewId, text: 'Edited', createdAt: 40, updatedAt: 70 })
  expect(unread(review, edited, reaction, await react('🎉', false, 71), await react('🎉', true, 72))).toEqual([])
  const added = await react('👏', true, 80)
  confirmFeedback(author.did, unread(added))
  expect(unread(review, reaction, added)).toEqual([])
})

it('drops withdrawn reviews and reactions', async () => {
  const { reviewer, reviewId, unread, review, react } = await setup()
  const reaction = await react('🎉', true, 50)
  expect(unread(review, reaction)).toHaveLength(2)
  expect(unread(review, reaction, await react('🎉', false, 60),
    await makeWire(reviewer, { type: 'gdmw:review-delete', projectId: PROJECT_ID, reviewId, author: reviewer.did, deletedAt: 60 }))).toEqual([])
})

it('separates identities, keeps what other tabs confirmed and notifies views', async () => {
  const { author, reviewer, unread, review, react } = await setup()
  const reaction = await react('🎉', true, 50)
  const listener = vi.fn()
  const stop = subscribeConfirmedFeedback(listener)
  confirmFeedback(reviewer.did, unread(review))
  expect(unread(review)).toHaveLength(1)
  confirmFeedback(author.did, unread(review))
  expect(listener).toHaveBeenCalledTimes(2)
  // Another tab confirms the reaction.
  const stored = JSON.parse(localStorage.getItem(KEY)!)
  const own = unread(reaction).map(event => `reaction.added ${event.actor} ${event.projectId} 🎉`)
  localStorage.setItem(KEY, JSON.stringify({ ...stored, [author.did]: [...stored[author.did], ...own] }))
  window.dispatchEvent(new StorageEvent('storage', { key: KEY }))
  expect(listener).toHaveBeenCalledTimes(3)
  expect(unread(review, reaction)).toEqual([])
  const later = await react('👏', true, 60)
  confirmFeedback(author.did, unread(later))
  expect(unread(review, reaction, later)).toEqual([])
  stop()
  confirmFeedback(author.did, unread(await react('🔥', true, 61)))
  expect(listener).toHaveBeenCalledTimes(4)
})

it.each(['nope', '[]', 'null', '{"x":1}'])('treats unreadable storage %s as nothing confirmed', async text => {
  const { author, unread, review } = await setup()
  localStorage.setItem(KEY, text)
  expect(unread(review)).toHaveLength(1)
  confirmFeedback(author.did, unread(review))
  expect(unread(review)).toEqual([])
})

it('remembers confirmations for the visit without storage', async () => {
  const { author, unread, review } = await setup()
  const fail = () => { throw new Error('Storage unavailable') }
  vi.stubGlobal('localStorage', { getItem: fail, setItem: fail, clear: () => {} })
  expect(unread(review)).toHaveLength(1)
  confirmFeedback(author.did, unread(review))
  expect(unread(review)).toEqual([])
})

import { beforeAll, expect, it, vi } from 'vitest'
import { signWireWithDelegation } from '@tik-choco/mistai/identity'
import { GLOBAL_ROOM_ID } from '../config'
import type { DidIdentity } from '../crypto/didIdentity'
import { approve, identities, PROJECT_ID, revoke, upsert } from '../test/fixtures'
import { deriveCatalog, projectReactions, createRecordStore } from './catalogStore'
import { COMMON_EMOJIS, MAX_PROJECT_REACTIONS, MEANING_EMOJIS, validEmoji } from './emoji'
import { createHistorySync } from './sync'
import { createCatalogAdapter } from './vault/catalogAdapter'
import { isCatalog, LIMITS, makeWire, readRecord, readWire } from './wires'
import type { CatalogRecord } from './wires'

const reviewId = '190b17ef-7ad2-43e4-b374-351e89cc5c45'
let root: DidIdentity, author: DidIdentity, member: DidIdentity, admin: DidIdentity, stranger: DidIdentity
let base: CatalogRecord[]
beforeAll(async () => {
  [root, author, member, admin, stranger] = await identities()
  base = await Promise.all([approve(root, author, 'member', 2), approve(root, member, 'member', 2),
    approve(root, admin, 'admin', 2), upsert(author)])
})
const view = (...records: CatalogRecord[]) => deriveCatalog([...base, ...records], [root.did], 100)
const react = (from: DidIdentity, active: boolean, updatedAt = 30, emoji = '👍') => makeWire(from, {
  type: 'gdmw:reaction', projectId: PROJECT_ID, emoji, active, updatedAt,
})
const review = (from: DidIdentity, text: string, updatedAt = 30) => makeWire(from, {
  type: 'gdmw:review', projectId: PROJECT_ID, reviewId, text, createdAt: 30, updatedAt,
})
const remove = (from: DidIdentity, target: DidIdentity = author) => makeWire(from, {
  type: 'gdmw:review-delete', projectId: PROJECT_ID, reviewId, author: target.did, deletedAt: 50,
})

it('validates one emoji grapheme within 32 UTF-8 bytes', () => {
  for (const emoji of [...COMMON_EMOJIS, ...MEANING_EMOJIS, '🇯🇵', '1️⃣', '👨‍👩‍👧', '👍🏽', '👩‍💻']) expect(validEmoji(emoji), emoji).toBe(true)
  for (const invalid of ['a', '👍👍', '', ' 👍', '👍 ', '🇯', '🇯🇵🇨🇳', '👨‍👩‍👧‍👦‍👨‍👩', 'a'.repeat(50), 1]) {
    expect(validEmoji(invalid), String(invalid)).toBe(false)
  }
})

it('validates signed reactions, bounds review text, and checks shape and timestamps', async () => {
  const records = await Promise.all([react(author, true), react(author, false), review(author, 'a'.repeat(LIMITS.review)), remove(admin)])
  for (const record of records) {
    const parsed = readRecord(JSON.parse(JSON.stringify(record)), 100)
    expect(parsed).toEqual(record)
    expect(parsed && isCatalog(parsed)).toBe(true)
  }
  const sign = (fields: object) => signWireWithDelegation({ v: 1, fromId: author.did, roomId: GLOBAL_ROOM_ID, ...fields }, author)
  for (const payload of [
    { type: 'gdmw:reaction', projectId: PROJECT_ID, emoji: '👍', active: 'true', updatedAt: 30 },
    { type: 'gdmw:reaction', projectId: 'bad', emoji: '👍', active: true, updatedAt: 30 },
    { type: 'gdmw:reaction', projectId: PROJECT_ID, emoji: '👍', active: true, updatedAt: 0 },
    { type: 'gdmw:reaction', projectId: PROJECT_ID, emoji: '👍👍', active: true, updatedAt: 30 },
    ...[' ', 'a'.repeat(LIMITS.review + 1), 34].map(text => ({ type: 'gdmw:review', projectId: PROJECT_ID, reviewId, text, createdAt: 30, updatedAt: 30 })),
    { type: 'gdmw:review', projectId: PROJECT_ID, reviewId, text: 'Hi', createdAt: 30, updatedAt: 29 },
    { type: 'gdmw:review-delete', projectId: PROJECT_ID, reviewId, author: 'bad', deletedAt: 50 },
  ]) expect(readRecord(await sign(payload), 100)).toBeUndefined()
  expect(readRecord({ ...records[0], active: false }, 100)).toBeUndefined()
})

it('counts approved people once per emoji and resolves removals and tied timestamps deterministically', async () => {
  const [initial, removed, other, outsider, heart] = await Promise.all([
    react(author, true), react(author, false, 40), react(member, true), react(stranger, true), react(author, true, 31, '❤️'),
  ])
  expect(projectReactions(view(initial, other, outsider), PROJECT_ID, author.did)).toEqual([{ emoji: '👍', count: 2, mine: true }])
  const records = [initial, removed, other, outsider, heart]
  expect(projectReactions(view(...records), PROJECT_ID, author.did)).toEqual([
    { emoji: '👍', count: 1, mine: false }, { emoji: '❤️', count: 1, mine: true },
  ])
  expect(projectReactions(view(...records.reverse()), PROJECT_ID, member.did)).toEqual([
    { emoji: '👍', count: 1, mine: true }, { emoji: '❤️', count: 1, mine: false },
  ])
  const tied = await react(author, true, 40)
  expect(view(removed, tied).reactions).toEqual(view(tied, removed).reactions)
  expect(projectReactions(view(...records, await revoke(root, member, 60)), PROJECT_ID, member.did)).toEqual([{ emoji: '❤️', count: 1, mine: false }])
})

it('sorts by count then first-reacted time, not the latest update', async () => {
  const records = await Promise.all([
    react(author, true, 10, '❤️'), react(author, true, 20, '👍'), react(member, true, 30, '👍'),
    react(author, true, 40, '❤️'), react(author, true, 25, '😂'),
  ])
  expect(projectReactions(view(...records.reverse()), PROJECT_ID, author.did)).toEqual([
    { emoji: '👍', count: 2, mine: true },
    { emoji: '❤️', count: 1, mine: true },
    { emoji: '😂', count: 1, mine: true },
  ])
})

it('enforces the active emoji cap per member, ignores extras, and permits adding after removal', async () => {
  const records = await Promise.all(COMMON_EMOJIS.slice(0, MAX_PROJECT_REACTIONS + 1).map((emoji, i) => react(author, true, i + 30, emoji)))
  const extra = COMMON_EMOJIS[MAX_PROJECT_REACTIONS]
  const newest = await react(member, true, 60, extra)
  const all = projectReactions(view(...records, newest), PROJECT_ID, author.did)
  expect(all.filter(reaction => reaction.mine)).toHaveLength(MAX_PROJECT_REACTIONS)
  expect(all.find(reaction => reaction.emoji === extra)).toEqual({ emoji: extra, count: 1, mine: false })
  expect(projectReactions(view(...records.toReversed(), newest), PROJECT_ID, author.did)).toEqual(all)
  const clear = await react(author, false, 70, COMMON_EMOJIS[0])
  expect(projectReactions(view(...records, clear), PROJECT_ID, author.did)).toHaveLength(MAX_PROJECT_REACTIONS - 1)
  const retry = await react(author, true, 80, extra)
  const after = projectReactions(view(retry, clear, ...records), PROJECT_ID, author.did)
  expect(after).toHaveLength(MAX_PROJECT_REACTIONS)
  expect(after.some(reaction => reaction.emoji === extra)).toBe(true)
})

it('resolves own edits and ignores unapproved reviews and unauthorized deletion; admins can permanently moderate', async () => {
  const [initial, edit, unapproved, invalidDelete, outsiderDelete, adminDelete, ownDelete] = await Promise.all([
    review(author, 'First'), review(author, 'Edited', 40), review(stranger, 'Not a member'),
    remove(member), remove(stranger), remove(admin), remove(author),
  ])
  expect(view(edit, initial, unapproved, invalidDelete, outsiderDelete).reviews.get(PROJECT_ID)).toEqual([edit])
  expect(view(initial, ownDelete, edit).reviews.has(PROJECT_ID)).toBe(false)
  expect(view(adminDelete, edit, initial, await revoke(root, admin, 60)).reviews.has(PROJECT_ID)).toBe(false)
  expect(view(adminDelete, await review(author, 'After deletion', 90)).reviews.has(PROJECT_ID)).toBe(false)
  const separate = await review(member, 'Separate reviewer')
  expect(view(initial, separate, adminDelete).reviews.get(PROJECT_ID)).toEqual([separate])
})

it('preserves reaction records in the vault and sends them separately from legacy sync batches', async () => {
  const reactions = await Promise.all([react(author, true), review(author, 'Great'), remove(admin)])
  const source = createRecordStore<CatalogRecord>()
  source.merge([...base, ...reactions])
  const adapter = createCatalogAdapter(source)
  const restored = adapter.parse(JSON.parse(JSON.stringify(await adapter.snapshot())))
  expect(restored.records).toEqual(source.get())
  const remote = createRecordStore<CatalogRecord>()
  await createCatalogAdapter(remote).apply(restored)
  expect(remote.get()).toEqual(source.get())
  const send = vi.fn()
  const sync = createHistorySync({ identity: author, snapshot: source.get, has: source.has, receive: vi.fn(), send, isPeer: () => true })
  await sync.handle('peer', await makeWire(member, { type: 'gdmw:sync-want', keys: source.get().map(record => record.signature) }))
  const frames = send.mock.calls.map(([, wire]) => wire)
  expect(frames[0].type).toBe('gdmw:sync-records')
  expect(frames[0].records).toHaveLength(base.length)
  expect(frames.slice(1)).toHaveLength(3)
  for (const reaction of reactions) expect(frames.slice(1)).toContainEqual(reaction)
  expect(frames.every(wire => !!readWire(JSON.parse(JSON.stringify(wire)), 100))).toBe(true)
})

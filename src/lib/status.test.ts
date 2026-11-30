import { signWireWithDelegation } from '@tik-choco/mistai/identity'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { GLOBAL_ROOM_ID } from '../config'
import type { DidIdentity } from '../crypto/didIdentity'
import { approve, identities, revoke, upsert } from '../test/fixtures'
import { deriveCatalog } from './catalogStore'
import { DAY_MS } from './delegation'
import {
  memberStatus, nextStatusExpiry, normalizeStatusText, setMyStatus, statusExpiresAt, statusExpiryChoice, statusFromRecord,
} from './status'
import { createHistorySync } from './sync'
import { parseCatalogSnapshot } from './vault/catalogAdapter'
import { isCatalog, makeWire, readRecord } from './wires'
import type { CatalogRecord, StatusFields, StatusRecord } from './wires'

let root: DidIdentity, member: DidIdentity, other: DidIdentity, stranger: DidIdentity
beforeAll(async () => { [root, member, other, stranger] = await identities() })
afterEach(() => vi.useRealTimers())

const status = (from: DidIdentity, fields: StatusFields & { setAt: number }) =>
  makeWire(from, { type: 'gdmw:status', ...fields }) as Promise<StatusRecord>
const roundTrip = (record: unknown) => readRecord(JSON.parse(JSON.stringify(record)))
function signRaw(from: DidIdentity, fields: Record<string, unknown>) {
  return signWireWithDelegation({ type: 'gdmw:status', v: 1, roomId: GLOBAL_ROOM_ID, fromId: from.did, ...fields }, from)
}

describe('status records', () => {
  it('signs, verifies and persists a preset, text, expiry and a clear', async () => {
    const records = await Promise.all([
      status(member, { preset: 'developing', text: '締切前！🎮', setAt: 10, expiresAt: 20 }),
      status(member, { text: 'x'.repeat(24), setAt: 11 }),
      status(member, { setAt: 12 }),
    ])
    for (const record of records) {
      expect(roundTrip(record)).toEqual(record)
      expect(isCatalog(record)).toBe(true)
    }
    expect(parseCatalogSnapshot({ v: 1, records }).records).toHaveLength(3)
  })

  it.each([
    ['text over 24 characters', { text: 'あ'.repeat(25), setAt: 10 }],
    ['a newline', { text: 'a\nb', setAt: 10 }],
    ['untrimmed text', { text: ' hi', setAt: 10 }],
    ['empty text', { text: '', setAt: 10 }],
    ['expiry before setAt', { preset: 'resting', setAt: 10, expiresAt: 10 }],
    ['expiry on a clear', { setAt: 10, expiresAt: 20 }],
    ['a malformed preset', { preset: 'Not A Preset!', setAt: 10 }],
    ['an unknown field', { preset: 'resting', setAt: 10, mood: 'happy' }],
  ])('rejects %s', async (_, fields) => {
    expect(roundTrip(await signRaw(member, fields))).toBeUndefined()
  })

  it('counts user-perceived characters, so 24 emoji fit', async () => {
    expect(roundTrip(await signRaw(member, { text: '👨‍👩‍👧'.repeat(24), setAt: 10 }))).toBeDefined()
  })

  it('accepts but does not show an unknown future preset', async () => {
    const future = roundTrip(await signRaw(member, { preset: 'streaming', setAt: 10 })) as StatusRecord
    expect(future).toBeDefined()
    expect(statusFromRecord(future, 11)).toBeUndefined()
    const withText = roundTrip(await signRaw(member, { preset: 'streaming', text: 'Live!', setAt: 10 })) as StatusRecord
    expect(statusFromRecord(withText, 11)).toEqual({ text: 'Live!', setAt: 10 })
  })
})

describe('derived statuses', () => {
  const view = (records: CatalogRecord[], now = 100) => deriveCatalog(records, [root.did], now)

  it('keeps the latest setAt per member regardless of arrival order, including clears', async () => {
    const policy = await Promise.all([approve(root, member, 'member', 1), approve(root, other, 'member', 1)])
    const [older, newer, cleared, others] = await Promise.all([
      status(member, { preset: 'composing', setAt: 30 }),
      status(member, { preset: 'playing', text: 'demo', setAt: 40 }),
      status(member, { setAt: 50 }),
      status(other, { preset: 'resting', setAt: 20 }),
    ])
    const catalog = view([...policy, newer, others, older])
    expect(memberStatus(catalog, member.did, 100)).toEqual({ preset: 'playing', text: 'demo', setAt: 40 })
    expect(memberStatus(catalog, other.did, 100)?.preset).toBe('resting')
    expect(memberStatus(view([...policy, cleared, newer]), member.did, 100)).toBeUndefined()
  })

  it('hides expired statuses and reports the next expiry', async () => {
    const policy = await approve(root, member, 'member', 1)
    const record = await status(member, { preset: 'recruiting', setAt: 10, expiresAt: 60 })
    const catalog = view([policy, record])
    expect(memberStatus(catalog, member.did, 59)?.preset).toBe('recruiting')
    expect(nextStatusExpiry(catalog, 59)).toBe(60)
    expect(memberStatus(catalog, member.did, 60)).toBeUndefined()
    expect(nextStatusExpiry(catalog, 60)).toBeUndefined()
  })

  it('shows only currently approved members', async () => {
    const records = await Promise.all([
      approve(root, member, 'member', 1), revoke(root, member, 70),
      status(member, { preset: 'developing', setAt: 10 }), status(stranger, { preset: 'developing', setAt: 10 }),
    ])
    expect(memberStatus(view(records, 60), member.did, 60)?.preset).toBe('developing')
    expect(view(records, 80).statuses.has(member.did)).toBe(false)
    expect(memberStatus(view(records, 80), member.did, 80)).toBeUndefined()
    expect(view(records, 60).statuses.has(stranger.did)).toBe(false)
  })
})

describe('setting your own status', () => {
  it('normalizes text, maps the expiry and clears when empty', async () => {
    const setStatus = vi.fn(async () => {})
    const now = new Date(2026, 10, 30, 15, 30).getTime()
    await setMyStatus({ setStatus }, { preset: 'illustrating', text: '  ラフ\n描いてる  ', expiry: 'today' }, now)
    expect(setStatus).toHaveBeenLastCalledWith({ preset: 'illustrating', text: 'ラフ 描いてる', expiresAt: new Date(2026, 11, 1).getTime() })
    await setMyStatus({ setStatus }, { text: 'hi', expiry: 'week' }, now)
    expect(setStatus).toHaveBeenLastCalledWith({ text: 'hi', expiresAt: now + 7 * DAY_MS })
    await setMyStatus({ setStatus }, { preset: 'resting', expiry: 'none' }, now)
    expect(setStatus).toHaveBeenLastCalledWith({ preset: 'resting' })
    await setMyStatus({ setStatus }, { text: '   ', expiry: 'today' }, now)
    expect(setStatus).toHaveBeenLastCalledWith({})
    await expect(setMyStatus({ setStatus }, { text: 'a'.repeat(25), expiry: 'none' }, now)).rejects.toThrow('入力内容を確認してください。')
    expect(setStatus).toHaveBeenCalledTimes(4)
  })

  it('picks the editor expiry matching an existing status', () => {
    const now = new Date(2026, 10, 30, 9).getTime()
    expect(statusExpiryChoice(undefined, now)).toBe('today')
    expect(statusExpiryChoice({ preset: 'resting', setAt: now }, now)).toBe('none')
    expect(statusExpiryChoice({ preset: 'resting', setAt: now, expiresAt: statusExpiresAt('today', now) }, now)).toBe('today')
    expect(statusExpiryChoice({ preset: 'resting', setAt: now, expiresAt: statusExpiresAt('week', now) }, now)).toBe('week')
    expect(normalizeStatusText('\t a \r\n b ')).toBe('a b')
  })
})

it('sends status records individually so legacy peers still accept the rest of a sync batch', async () => {
  const [sender, receiver] = await identities()
  const legacy = await upsert(sender)
  const record = await status(sender, { preset: 'developing', setAt: 30 })
  const send = vi.fn()
  const sync = createHistorySync({ identity: sender, snapshot: () => [legacy, record], has: () => false, send, isPeer: () => true, receive: vi.fn() })
  await sync.handle('receiver', await makeWire(receiver, { type: 'gdmw:sync-want', keys: [legacy.signature, record.signature] }))
  expect(send.mock.calls).toEqual([
    ['receiver', expect.objectContaining({ type: 'gdmw:sync-records', records: [legacy] })],
    ['receiver', record],
  ])
})

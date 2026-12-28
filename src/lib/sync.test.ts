import { afterEach, expect, it, vi } from 'vitest'
import { identities, PROJECT_ID, upsert } from '../test/fixtures'
import { DAY_MS } from './delegation'
import { utcDay, utcDayStart } from './statsDays'
import { createHistorySync } from './sync'
import { LIMITS, makeWire } from './wires'

afterEach(() => vi.useRealTimers())

it('syncs recruiting and legacy project records without dropping the optional recruitment field', async () => {
  const [sender, receiver] = await identities()
  const legacy = await upsert(sender)
  const recruiting = await upsert(sender, { rev: 2, updatedAt: 30, recruitment: { roles: ['writer'], description: 'Join us' } })
  const send = vi.fn()
  const source = createHistorySync({ identity: sender, snapshot: () => [legacy, recruiting], has: () => false, send, isPeer: () => true, receive: vi.fn() })
  const receive = vi.fn()
  const remote = createHistorySync({ identity: receiver, snapshot: () => [], has: () => false, send: vi.fn(), isPeer: () => true, receive })
  const request = await makeWire(receiver, { type: 'gdmw:sync-want', keys: [legacy.signature, recruiting.signature] })
  await source.handle('receiver', request)
  expect(send).toHaveBeenCalledOnce()
  await remote.handle('sender', send.mock.calls[0][1])
  expect(receive).toHaveBeenCalledExactlyOnceWith([legacy, recruiting], false)
})

it('sends projects with newer fields and reactions individually to keep legacy sync batches readable', async () => {
  const [sender, receiver] = await identities()
  const legacy = await upsert(sender)
  const game = await upsert(sender, { rev: 2, updatedAt: 30, gameUrl: 'https://example.com/game' })
  const categorized = await upsert(sender, { rev: 3, updatedAt: 40, kind: 'art' })
  const vrchat = await upsert(sender, { rev: 4, updatedAt: 50, vrchatWorld: true })
  const reaction = await makeWire(sender, { type: 'gdmw:reaction', projectId: PROJECT_ID, emoji: '👍', active: true, updatedAt: 30 })
  const adult = await upsert(sender, { rev: 5, updatedAt: 60, contentRating: 'adult' })
  const question = await upsert(sender, { rev: 6, updatedAt: 70, reviewQuestion: 'What worked?' })
  const records = [legacy, game, categorized, vrchat, adult, question, reaction]
  const send = vi.fn()
  const sync = createHistorySync({ identity: sender, snapshot: () => records, has: () => false, send, isPeer: () => true, receive: vi.fn() })
  const request = await makeWire(receiver, { type: 'gdmw:sync-want', keys: records.map(record => record.signature) })

  await sync.handle('receiver', request)

  expect(send.mock.calls).toEqual([
    ['receiver', expect.objectContaining({ type: 'gdmw:sync-records', records: [legacy] })],
    ['receiver', game],
    ['receiver', categorized],
    ['receiver', vrchat],
    ['receiver', adult],
    ['receiver', question],
    ['receiver', reaction],
  ])
})

it('sends stand-in records and avatar blocks alone while preserving legacy batches', async () => {
  const [sender, receiver] = await identities()
  const legacy = await upsert(sender)
  const standin = await makeWire(sender, { type: 'gdmw:standin', enabled: true,
    sources: { works: false, profile: false }, updatedAt: Date.now() })
  const note = await makeWire(sender, { type: 'gdmw:standin-note', subject: receiver.did, text: 'Hello', createdAt: Date.now() })
  const retraction = await makeWire(sender, { type: 'gdmw:standin-note-delete', subject: receiver.did, noteSignature: note.signature, deletedAt: Date.now() })
  const block = await makeWire(sender, { type: 'gdmw:avatar-block', sha256: 'a'.repeat(64), blockedAt: Date.now() })
  const records = [legacy, standin, note, retraction, block]
  const send = vi.fn()
  const source = createHistorySync({ identity: sender, snapshot: () => records, has: () => false, send, isPeer: () => true, receive: vi.fn() })
  await source.handle('receiver', await makeWire(receiver, { type: 'gdmw:sync-want', keys: records.map(record => record.signature) }))
  expect(send.mock.calls).toEqual([
    ['receiver', expect.objectContaining({ type: 'gdmw:sync-records', records: [legacy] })],
    ['receiver', standin],
    ['receiver', note],
    ['receiver', retraction],
    ['receiver', block],
  ])
})

it('negotiates signed stats through digests and filters expired data in all sync directions', async () => {
  const [sender, receiver] = await identities()
  const today = utcDayStart(Date.now())
  vi.setSystemTime(today)
  const catalog = await upsert(sender)
  const makeStats = (at: number) => makeWire(sender, {
    type: 'gdmw:stats', day: utcDay(at), updatedAt: at, views: { [PROJECT_ID]: 3 },
  })
  const [fresh, expiring] = await Promise.all([makeStats(today), makeStats(today - 89 * DAY_MS)])
  const expiredDigest = await makeWire(sender, {
    type: 'gdmw:sync-digest', keys: [expiring.signature, fresh.signature], statsDays: [expiring.day, fresh.day],
  })
  const expiredReply = await makeWire(sender, { type: 'gdmw:sync-records', records: [expiring, fresh] })
  vi.setSystemTime(today + DAY_MS)
  const isPeer = () => true
  const has = () => false
  const send = vi.fn()
  const sync = createHistorySync({ identity: sender, snapshot: () => [catalog, expiring, fresh], has, send, isPeer, receive: vi.fn() })
  await sync.announce('receiver')
  expect(send.mock.calls.map(([, wire]) => [wire.keys, wire.statsDays])).toEqual([
    [[catalog.signature], undefined], [[fresh.signature], [fresh.day]],
  ])

  const sendBack = vi.fn()
  const receive = vi.fn()
  const remote = createHistorySync({ identity: receiver, snapshot: () => [], has, send: sendBack, isPeer, receive })
  await remote.handle('sender', expiredDigest)
  expect(sendBack).toHaveBeenCalledExactlyOnceWith('sender', expect.objectContaining({
    type: 'gdmw:sync-want', keys: [fresh.signature],
  }))
  send.mockClear()
  const request = await makeWire(receiver, { type: 'gdmw:sync-want', keys: [expiring.signature, fresh.signature, catalog.signature] })
  await sync.handle('receiver', request)
  expect(send.mock.calls.map(([, wire]) => wire.records)).toEqual([[catalog], [fresh]])
  await remote.handle('sender', expiredReply)
  expect(receive).toHaveBeenCalledExactlyOnceWith([fresh], false)
})

it('finishes one listing before the next, even when they are requested together or one fails', async () => {
  const [sender] = await identities()
  const records = await Promise.all(Array.from({ length: LIMITS.syncKeys + 1 }, (_, index) => upsert(sender, { rev: index + 1 })))
  const send = vi.fn()
  const sync = createHistorySync({ identity: sender, snapshot: () => records, has: () => false, send, isPeer: () => true, receive: vi.fn() })
  await Promise.all([sync.announce('a'), sync.announce(null), sync.announce('b')])
  expect(send.mock.calls.map(([to, wire]) => [to, wire.keys.length])).toEqual(
    ['a', null, 'b'].flatMap(to => [[to, LIMITS.syncKeys], [to, 1]]))
  send.mockImplementationOnce(() => { throw new Error('Failed') })
  const failing = sync.announce('a')
  const next = sync.announce('b')
  await expect(failing).rejects.toThrow('Failed')
  await next
  expect(send).toHaveBeenLastCalledWith('b', expect.objectContaining({ type: 'gdmw:sync-digest' }))
})

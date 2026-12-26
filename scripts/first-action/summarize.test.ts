import { expect, it } from 'vitest'
import { approve, identities, PROJECT_ID, remove, revoke, upsert } from '../../src/test/fixtures'
import { makeWire } from '../../src/lib/wires'
import type { VerifiedRecord } from '../../src/lib/wires'
import { checkSync } from './metrics'
import { summarize, WINDOW_MS } from './summarize'

const MIN = 60_000
const T0 = 1_000 * MIN

it('counts linked waits and first actions without exposing people', async () => {
  const [root, poster, reactor, direct, rejected] = await identities()
  const ask = (from: typeof root, requestedAt: number) =>
    makeWire(from, { type: 'gdmw:approval-request', displayName: 'dummy-name', message: '', requestedAt })
  const askPoster = await ask(poster, T0 - 2 * MIN)
  const askReactor = await ask(reactor, T0 - 4 * MIN)
  const askRejected = await ask(rejected, T0)
  const grant = (subject: typeof root, issuedAt: number, requestSignature: string) =>
    makeWire(root, { type: 'gdmw:approval', subject: subject.did, role: 'member', issuedAt, requestSignature })
  const records: VerifiedRecord[] = [
    askPoster, askReactor, askRejected,
    await grant(poster, T0, askPoster.signature),
    await grant(reactor, T0, askReactor.signature),
    await approve(root, poster, 'admin', T0 + 50 * MIN), // 役割の変更は対象を増やさない。
    await approve(root, direct, 'member', T0 + WINDOW_MS),
    await makeWire(root, { type: 'gdmw:request-reject', subject: rejected.did, requestSignature: askRejected.signature, rejectedAt: T0 + 30 * MIN }),
    await upsert(poster, { createdAt: T0 + 10 * MIN, updatedAt: T0 + 10 * MIN }),
    await upsert(poster, { createdAt: T0 + 10 * MIN, updatedAt: T0 + 20 * MIN, rev: 2 }),
    await makeWire(reactor, { type: 'gdmw:reaction', projectId: PROJECT_ID, emoji: '👍', active: true, updatedAt: T0 + 6 * MIN }),
    // 7 日を過ぎた感想は数えない。
    await makeWire(reactor, { type: 'gdmw:review', projectId: PROJECT_ID, reviewId: PROJECT_ID, text: 'x', createdAt: T0 + WINDOW_MS + 1, updatedAt: T0 + WINDOW_MS + 1 }),
  ]
  const result = summarize(records, { roots: [root.did], asOf: T0 + WINDOW_MS + MIN })
  expect(result).toMatchObject({
    approved: 3, notYetSevenDays: 1, pendingRequests: 0,
    approvalWait: { count: 2, medianMinutes: 3, minMinutes: 2, maxMinutes: 4, withoutRequest: 1, requestMissing: 0 },
    rejectionWait: { count: 1, medianMinutes: 30 },
    firstAction: {
      postOrFeedback: { people: 1, of: 2, delay: { medianMinutes: 10 } },
      feedback: { people: 0, of: 2, delay: { count: 0 } },
      withReaction: { people: 2, of: 2, delay: { medianMinutes: 8 } },
    },
  })
  const text = JSON.stringify(result)
  expect(text).not.toContain('did:key')
  expect(text).not.toContain('dummy-name')

  // 基準時刻より後の記録と、期間外の承認は無かったものとして扱う。
  expect(summarize(records, { roots: [root.did], asOf: T0 + MIN })).toMatchObject({ approved: 2, notYetSevenDays: 2, pendingRequests: 1 })
  expect(summarize(records, { roots: [root.did], asOf: T0 + 2 * WINDOW_MS, until: T0 + 1 }).approved).toBe(2)
})

it('keeps the first approval and historical actions, but drops deleted works', async () => {
  const [root, author, reader] = await identities()
  const asOf = 20 + WINDOW_MS
  const records = await Promise.all([
    approve(root, author, 'member', 1),
    approve(root, reader, 'member', 2),
    revoke(root, reader, 3),
    approve(root, reader, 'member', 15),
    upsert(author),
    makeWire(reader, { type: 'gdmw:review', projectId: PROJECT_ID, reviewId: PROJECT_ID,
      text: 'dummy-body', createdAt: 30, updatedAt: 30 }),
    makeWire(reader, { type: 'gdmw:review-delete', projectId: PROJECT_ID, reviewId: PROJECT_ID,
      author: reader.did, deletedAt: 31 }),
    remove(author, asOf + 1),
  ])
  const options = { roots: [root.did], asOf }
  const result = summarize(records.reverse(), options)
  expect(result).toMatchObject({
    approved: 2,
    firstAction: { postOrFeedback: { people: 2, of: 2, rate: 1 } },
    feedbackReach: { works: 1, of: 1, rate: 1, withAdmin: 0 },
  })
  expect(JSON.stringify(result)).not.toMatch(/dummy-body|did:key|190b17ef/)
  expect(summarize(records, { ...options, from: 10 }).approved).toBe(0)
  expect(summarize(records, { ...options, asOf: asOf + 1 })).toMatchObject({
    feedbackReach: { works: 0, of: 0, rate: null, excluded: { deleted: 1 } },
    firstAction: { postOrFeedback: { people: 2 } },
  })
})

it('counts a work once, excludes the author and teammates, and includes an outside admin even after cancellation', async () => {
  const [root, author, teammate, reader] = await identities()
  const asOf = 20 + WINDOW_MS
  const react = (actor: typeof root, updatedAt: number, active = true) =>
    makeWire(actor, { type: 'gdmw:reaction', projectId: PROJECT_ID, emoji: '👍', active, updatedAt })
  const records = await Promise.all([
    approve(root, author, 'member', 1),
    approve(root, teammate, 'admin', 2),
    approve(root, reader, 'member', 3),
    makeWire(author, { type: 'gdmw:group-upsert', groupId: PROJECT_ID, name: 'dummy-group',
      createdAt: 10, updatedAt: 10, rev: 1, members: [teammate.did, reader.did] }),
    makeWire(teammate, { type: 'gdmw:group-membership', groupId: PROJECT_ID, joined: true, updatedAt: 11 }),
    upsert(author), react(author, 21), react(teammate, 22), react(reader, asOf + 1),
    react(root, 23), react(root, 24, false),
  ])
  const options = { roots: [root.did], asOf: asOf + 1 }
  expect(summarize(records, options).feedbackReach).toMatchObject({
    works: 1, of: 1, withAdmin: 1, adminOnly: 1,
    excludedResponses: { self: 1, sameGroup: 1, outsideWindow: 1 },
  })
  expect(summarize([...records, await react(reader, asOf)], options).feedbackReach)
    .toMatchObject({ works: 1, of: 1, withAdmin: 1, adminOnly: 0 })
  expect(summarize(records, { ...options, asOf: asOf - 1 }).feedbackReach)
    .toMatchObject({ of: 0, excluded: { notYetSevenDays: 1 } })
})

it('requires an announcement and checks signatures even when counts match', () => {
  const records = new Map([['dummy-a', true]])
  expect(checkSync(new Set(), records).complete).toBe(false)
  expect(checkSync(new Set(['dummy-b']), records)).toMatchObject({ complete: false, missing: 1 })
  expect(checkSync(new Set(['dummy-a']), records)).toMatchObject({ complete: true, missing: 0 })
})

import { expect, it } from 'vitest'
import { approve, identities, PROJECT_ID, upsert } from '../../src/test/fixtures'
import { makeWire } from '../../src/lib/wires'
import type { VerifiedRecord } from '../../src/lib/wires'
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

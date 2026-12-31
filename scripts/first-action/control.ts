// 集計ページと同じ処理を、正常な相手、応答しない相手、相手なしで試す。
// 手順と結果は docs/first-action-control.md。公開ビルドには含まれない。
import { createDidIdentity } from '../../src/crypto/didIdentity'
import { makeWire } from '../../src/lib/wires'
import type { VerifiedRecord } from '../../src/lib/wires'
import { approve, upsert } from '../../src/test/fixtures'
import type { collect } from './collect'
import type { Stage } from './stages'
import { summarize, WINDOW_MS } from './summarize'

export type Report = Awaited<ReturnType<typeof collect>>
type Case = {
  name: string
  /** broken は接続を作れない相手、silent は接続しても一覧を送らない相手。 */
  peer?: 'healthy' | 'broken' | 'silent'
  stoppedAt: Stage | null
}
export type Control = Case & {
  room: string
  seconds: number
  asOf: number
  roots: readonly string[]
  records: readonly VerifiedRecord[]
  /** 相手が入室したら呼ぶ。集計側はそのあとに始める。 */
  ready: () => void
  done: (report: Report) => void
  failed: (error: unknown) => void
}
declare global {
  interface Window { controls?: Map<string, Control> }
}

const CASES: readonly Case[] = [
  { name: '正常な相手', peer: 'healthy', stoppedAt: null },
  { name: '無応答の相手', peer: 'broken', stoppedAt: 'answer' },
  { name: 'つながるが一覧を送らない相手', peer: 'silent', stoppedAt: 'digest' },
  { name: '相手なし', stoppedAt: 'discovery' },
]
const SECONDS = 30
const T0 = 1_000 * 60_000
const WORKS = 40
const REVIEWED = 10

/** 40 作品のうち 10 作品に感想がある、架空の記録。 */
async function fakeRecords() {
  const [root, author, reader] = await Promise.all([createDidIdentity(), createDidIdentity(), createDidIdentity()])
  const ids = Array.from({ length: WORKS }, () => crypto.randomUUID())
  const at = T0 + 60_000
  const records: VerifiedRecord[] = await Promise.all([
    approve(root, author, 'member', T0),
    approve(root, reader, 'member', T0),
    ...ids.map(projectId => upsert(author, { projectId, createdAt: at, updatedAt: at })),
    ...ids.slice(0, REVIEWED).map(projectId => makeWire(reader, {
      type: 'gdmw:review', projectId, reviewId: crypto.randomUUID(), text: 'dummy', createdAt: at + 60_000, updatedAt: at + 60_000,
    })),
  ])
  return { records, roots: [root.did], asOf: at + WINDOW_MS + 1 }
}

function frame(id: string, role: 'collector' | 'peer') {
  const element = document.createElement('iframe')
  element.src = `./controlFrame.html?id=${id}&role=${role}`
  document.body.append(element)
}

async function run() {
  const fake = await fakeRecords()
  const expected = JSON.stringify(summarize(fake.records, fake))
  const controls = window.controls = new Map<string, Control>()
  const reports = await Promise.all(CASES.map((test, index) => new Promise<Report>((done, failed) => {
    const id = String(index)
    controls.set(id, { ...test, ...fake, room: `gdm-world-control-${crypto.randomUUID()}`, seconds: SECONDS, ready: () => frame(id, 'collector'), done, failed })
    if (test.peer) frame(id, 'peer')
    else frame(id, 'collector')
  })))
  const cases = CASES.map((test, index) => {
    const { announced, received, missing, complete, peers, syncErrors, blockedSends, stages, result } = reports[index]
    const applied = JSON.stringify(result) === expected
    const healthy = test.stoppedAt === null
    const ok = stages.stoppedAt === test.stoppedAt && complete === healthy && applied === healthy
      && received === (healthy ? fake.records.length : 0)
      && (test.stoppedAt !== 'answer' || (stages.replied > 0 && stages.offersSent > 0 && stages.timedOut > 0 && stages.answersReceived === 0))
      && (test.stoppedAt !== 'discovery' || stages.discovered === 0)
    return {
      name: test.name, ok, expected: test.stoppedAt, announced, received, missing, complete, peers, syncErrors, blockedSends,
      applied, feedbackReach: `${result.feedbackReach.works}/${result.feedbackReach.of}`, stages,
    }
  })
  return { control: true, ranAt: new Date().toISOString(), records: fake.records.length, ok: cases.every(test => test.ok), cases }
}

const output = document.querySelector('output')!
const button = document.querySelector('button')!
function start() {
  button.disabled = true
  output.textContent = `試験中: 約 ${SECONDS + 5} 秒`
  run().then(report => { output.textContent = JSON.stringify(report, null, 2) },
    error => { output.textContent = `試験を終えられませんでした: ${error}` })
    .finally(() => { output.dataset.done = 'true' })
}
button.addEventListener('click', start)
if (new URLSearchParams(location.search).has('run')) start()

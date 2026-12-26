// 本番の公開ルームから署名付き記録を読み、集計だけを画面に出す。
// 使い方と注意は docs/first-action-baseline.md。公開ビルドには含まれない。
import { GLOBAL_ROOM_ID, ROOT_ADMIN_DIDS } from '../../src/config'
import { createDidIdentity } from '../../src/crypto/didIdentity'
import { acquireRoom, DELIVERY_RELIABLE, EVENT_RAW, localNodeId, subscribeEvent } from '../../src/lib/mistClient'
import { createHistorySync, decodeFrame, encodeFrame } from '../../src/lib/sync'
import { isRecord, readWire } from '../../src/lib/wires'
import type { VerifiedRecord } from '../../src/lib/wires'
import { checkSync } from './metrics'
import { summarize } from './summarize'

const output = document.querySelector('output')!
const button = document.querySelector('button')!
const params = new URLSearchParams(location.search)

function time(name: string) {
  const text = params.get(name)
  if (text === null) return undefined
  const value = Date.parse(text)
  // 時差の書き忘れで、測る場所によって結果が変わるのを防ぐ。
  if (Number.isNaN(value) || !/(Z|[+-]\d\d:\d\d)$/.test(text)) throw new Error(`${name} は 2026-12-21T00:00:00+09:00 の形で指定してください。`)
  return value
}

async function run() {
  const from = time('from')
  const until = time('until')
  const asOf = time('asOf') ?? Date.now()
  const seconds = Number(params.get('wait') ?? 45)
  if (!(seconds > 0 && seconds <= 300)) throw new Error('wait は 1〜300 の秒数で指定してください。')

  const records = new Map<string, VerifiedRecord>()
  const announced = new Set<string>()
  const peers = new Set<string>()
  let blocked = 0
  let errors = 0
  // このページだけの使い捨ての ID。保存せず、本人の ID も読まない。
  const identity = await createDidIdentity()
  const lease = acquireRoom(GLOBAL_ROOM_ID)
  const add = (list: readonly VerifiedRecord[]) => {
    for (const record of list) if (record.type !== 'gdmw:stats') records.set(record.signature, record)
  }
  const sync = createHistorySync({
    identity,
    snapshot: () => [],
    has: key => records.has(key),
    receive: add,
    isPeer: id => peers.has(id),
    send(to, wire) {
      // 相手の一覧にある記録を求める要求だけを送る。
      if (wire.type !== 'gdmw:sync-want' || to === null) { blocked++; return }
      void lease.ready.then(node => node.sendMessage(to, encodeFrame(wire), DELIVERY_RELIABLE, GLOBAL_ROOM_ID))
        .catch(() => { errors++ })
    },
  })
  const off = subscribeEvent((type, from, payload, room) => {
    if (type !== EVENT_RAW || room !== GLOBAL_ROOM_ID || from === localNodeId()) return
    const wire = readWire(decodeFrame(payload))
    if (!wire) return
    if (isRecord(wire)) { add([wire]); return }
    if (wire.type !== 'gdmw:sync-digest' && wire.type !== 'gdmw:sync-records') return
    if (wire.type === 'gdmw:sync-digest') {
      if (wire.statsDays) return // 閲覧統計は使わない。
      for (const key of wire.keys) announced.add(key)
    }
    peers.add(from)
    void sync.handle(from, wire).catch(() => { errors++ })
  })
  try {
    await lease.ready
    for (let left = seconds; left > 0; left--) {
      output.textContent = `取得中: あと ${left} 秒、${records.size} / ${announced.size} 件`
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
  } finally {
    off()
    lease.release()
  }
  const syncCheck = checkSync(announced, records)
  output.textContent = JSON.stringify({
    retrievedAt: new Date().toISOString(),
    asOf: new Date(asOf).toISOString(),
    from: from === undefined ? null : new Date(from).toISOString(),
    until: until === undefined ? null : new Date(until).toISOString(),
    // complete が false の結果は使わない。
    ...syncCheck,
    complete: syncCheck.complete && errors === 0 && blocked === 0,
    peers: peers.size, syncErrors: errors, blockedSends: blocked,
    result: summarize([...records.values()], { roots: ROOT_ADMIN_DIDS, asOf, from, until }),
  }, null, 2)
}

function start() {
  button.disabled = true
  run().catch(() => { output.textContent = '集計できませんでした。日時・待ち時間の指定と接続を確認してください。' })
    .finally(() => { output.dataset.done = 'true' })
}

button.addEventListener('click', start)
if (params.has('run')) start()

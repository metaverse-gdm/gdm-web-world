// 本番の公開ルームから署名付き記録を読み、集計だけを画面に出す。
// 使い方と注意は docs/first-action-baseline.md。公開ビルドには含まれない。
import { GLOBAL_ROOM_ID, ROOT_ADMIN_DIDS } from '../../src/config'
import { collect } from './collect'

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
  const report = await collect({
    roomId: GLOBAL_ROOM_ID, roots: ROOT_ADMIN_DIDS, seconds, from, until, asOf,
    progress(text) { output.textContent = text },
  })
  output.textContent = JSON.stringify(report, null, 2)
}

function start() {
  button.disabled = true
  run().catch(() => { output.textContent = '集計できませんでした。日時・待ち時間の指定と接続を確認してください。' })
    .finally(() => { output.dataset.done = 'true' })
}

button.addEventListener('click', start)
if (params.has('run')) start()

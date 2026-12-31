// 指定したルームから署名付き記録を読み、件数だけの集計にする。
// 本番の測定（page.ts）と対照試験（controlFrame.ts）が同じ処理を使う。
import { createDidIdentity } from '../../src/crypto/didIdentity'
import { acquireRoom, DELIVERY_RELIABLE, EVENT_PEER_CONNECTED, EVENT_RAW, localNodeId, setLocalNodeId, subscribeEvent } from '../../src/lib/mistClient'
import { createHistorySync, decodeFrame, encodeFrame } from '../../src/lib/sync'
import { isRecord, readWire } from '../../src/lib/wires'
import type { VerifiedRecord } from '../../src/lib/wires'
import { checkSync } from './metrics'
import { observeConnections, stoppedAt } from './stages'
import { summarize } from './summarize'
import type { Options } from './summarize'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export async function collect({ roomId, seconds, progress, ...options }: Options & {
  roomId: string
  seconds: number
  progress: (text: string) => void
}) {
  const { from, until, asOf } = options
  const records = new Map<string, VerifiedRecord>()
  const announced = new Set<string>()
  const peers = new Set<string>()
  const connected = new Set<string>()
  const listed = new Set<string>()
  let joined: boolean
  let blocked = 0
  let errors = 0
  // このページだけの使い捨ての ID。保存せず、本人の ID も読まない。
  const identity = await createDidIdentity()
  // mistlib では端末 ID の小さい側が接続を提案する。相手の番だと、応答しない相手と不在を区別できない。
  setLocalNodeId(`00000000${crypto.randomUUID().slice(8)}`)
  const connections = observeConnections()
  const lease = acquireRoom(roomId)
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
      void lease.ready.then(node => node.sendMessage(to, encodeFrame(wire), DELIVERY_RELIABLE, roomId))
        .catch(() => { errors++ })
    },
  })
  const off = subscribeEvent((type, from, payload, room) => {
    if (room !== roomId || from === localNodeId()) return
    if (type === EVENT_PEER_CONNECTED && from) connected.add(from)
    if (type !== EVENT_RAW) return
    const wire = readWire(decodeFrame(payload))
    if (!wire) return
    if (isRecord(wire)) { add([wire]); return }
    if (wire.type !== 'gdmw:sync-digest' && wire.type !== 'gdmw:sync-records') return
    if (wire.type === 'gdmw:sync-digest') {
      if (wire.statsDays) return // 閲覧統計は使わない。
      listed.add(from)
      for (const key of wire.keys) announced.add(key)
    }
    peers.add(from)
    void sync.handle(from, wire).catch(() => { errors++ })
  })
  let counts: ReturnType<typeof connections.counts>
  try {
    progress('入室中')
    // 入室できないときも、段階を出して終える。
    joined = await Promise.race([lease.ready.then(() => true, () => false), sleep(seconds * 1000).then(() => false)])
    for (let left = seconds; joined && left > 0; left--) {
      progress(`取得中: あと ${left} 秒、${records.size} / ${announced.size} 件`)
      await sleep(1000)
    }
  } finally {
    counts = connections.counts()
    off()
    lease.release()
    connections.restore()
  }
  const syncCheck = checkSync(announced, records)
  return {
    retrievedAt: new Date().toISOString(),
    asOf: new Date(asOf).toISOString(),
    from: from === undefined ? null : new Date(from).toISOString(),
    until: until === undefined ? null : new Date(until).toISOString(),
    // complete が false の結果は使わない。
    ...syncCheck,
    complete: syncCheck.complete && errors === 0 && blocked === 0,
    peers: peers.size, syncErrors: errors, blockedSends: blocked,
    stages: {
      stoppedAt: stoppedAt({ joined, counts, connectedPeers: connected.size, digestPeers: listed.size, missing: syncCheck.missing }),
      joined, ...counts, connectedPeers: connected.size, digestPeers: listed.size,
    },
    result: summarize([...records.values()], options),
  }
}

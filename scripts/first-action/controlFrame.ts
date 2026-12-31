// 対照試験の 1 台分。集計側か相手のどちらかになる。
import { createDidIdentity } from '../../src/crypto/didIdentity'
import { acquireRoom, DELIVERY_RELIABLE, EVENT_PEER_CONNECTED, EVENT_RAW, localNodeId, subscribeEvent } from '../../src/lib/mistClient'
import { createHistorySync, decodeFrame, encodeFrame } from '../../src/lib/sync'
import { readWire } from '../../src/lib/wires'
import { collect } from './collect'
import type { Control } from './control'
import { isolate } from './controlNetwork'

async function peer({ room, records, peer: kind, ready }: Control) {
  const connected = new Set<string>()
  const lease = acquireRoom(room)
  const sync = createHistorySync({
    identity: await createDidIdentity(),
    snapshot: () => records,
    has: () => true,
    receive() {},
    isPeer: id => connected.has(id),
    send(to, wire) {
      void lease.ready.then(node => node.sendMessage(to, encodeFrame(wire), DELIVERY_RELIABLE, room))
    },
  })
  subscribeEvent((type, from, payload, id) => {
    if (id !== room || !from || from === localNodeId()) return
    if (type === EVENT_PEER_CONNECTED) {
      connected.add(from)
      if (kind !== 'silent') void sync.announce(from)
    } else if (type === EVENT_RAW) {
      const wire = readWire(decodeFrame(payload))
      if (wire?.type === 'gdmw:sync-want') void sync.handle(from, wire)
    }
  })
  await lease.ready
  ready()
}

const params = new URLSearchParams(location.search)
const role = params.get('role')
const control = (parent as Window).controls!.get(params.get('id')!)!
isolate(control.room, role === 'peer' && control.peer === 'broken')
if (role === 'peer') peer(control).catch(control.failed)
else {
  const { room: roomId, seconds, roots, asOf } = control
  collect({ roomId, seconds, roots, asOf, progress() {} }).then(control.done, control.failed)
}

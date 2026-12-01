import { clearDelegation, saveDelegation, signDelegation, signWireWithDelegation } from '@tik-choco/mistai/identity'
import { afterEach, expect, it } from 'vitest'
import { GLOBAL_ROOM_ID } from '../config'
import { identities, PROJECT_ID } from '../test/fixtures'
import { CLOCK_SKEW_MS } from './delegation'
import { isRecord, makeWire, personId, PRESENCE_MAX_BYTES, PRESENCE_TTL_MS, readRecord, readWire } from './wires'

afterEach(() => clearDelegation())

it('signs standalone delegated presence and refuses to read it as a record or sync batch', async () => {
  const [root, leaf] = await identities()
  const now = Date.now()
  saveDelegation(await signDelegation(root, leaf.did, { now }))
  const wire = await makeWire(leaf, { type: 'gdmw:presence', activity: 'playing', since: now, sentAt: now, projectId: PROJECT_ID })
  const received = readWire(JSON.parse(JSON.stringify(wire)), now)!
  expect(personId(received)).toBe(root.did)
  expect(isRecord(received)).toBe(false)
  expect(readRecord(wire, now)).toBeUndefined()
  const batch = await signWireWithDelegation({ v: 1, roomId: GLOBAL_ROOM_ID, fromId: root.did, type: 'gdmw:sync-records', records: [wire] }, root)
  expect(readWire(batch, now)).toBeUndefined()
})

it('validates fresh timestamps, bounded tokens, allowed keys and project IDs', async () => {
  const [author] = await identities()
  const now = Date.now()
  const fields = { v: 1, roomId: GLOBAL_ROOM_ID, fromId: author.did, type: 'gdmw:presence', activity: 'online', since: now - 1000, sentAt: now }
  const sign = (changes: Record<string, unknown> = {}) => signWireWithDelegation({ ...fields, ...changes }, author)
  expect(readWire(await sign(), now)).toBeDefined()
  expect(readWire(await sign({ activity: 'future-activity', projectId: PROJECT_ID }), now)).toBeDefined()
  expect(readWire(await sign({ sentAt: now + CLOCK_SKEW_MS }), now)).toBeDefined()
  for (const changes of [
    { sentAt: now - PRESENCE_TTL_MS - 1, since: now - PRESENCE_TTL_MS - 1 },
    { sentAt: now + CLOCK_SKEW_MS + 1 }, { since: now + 1 },
    { activity: 'x'.repeat(33) }, { activity: 4 }, { activity: 'playing', projectId: 'invalid' },
    { projectId: PROJECT_ID }, { extra: true }, { delegation: { padding: 'x'.repeat(PRESENCE_MAX_BYTES) } },
  ]) expect(readWire(await sign(changes), now)).toBeUndefined()
  expect(readWire({ ...await sign(), activity: 'playing' }, now)).toBeUndefined()
})

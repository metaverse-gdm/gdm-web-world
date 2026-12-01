import { expect, it } from 'vitest'
import { PROJECT_ID } from '../test/fixtures'
import { activityStatus, createLocalActivity, createPresenceStore, PRESENCE_DISCONNECT_GRACE_MS, PRESENCE_PLAY_LIMIT_MS, PRESENCE_TTL_MS } from './presence'
import type { PresencePayload } from './wires'

const now = 100_000
const heartbeat = (sentAt = now, activity = 'online'): PresencePayload => ({ type: 'gdmw:presence', activity, since: now, sentAt })

it('expires heartbeats at their TTL and ignores unapproved or revoked members', () => {
  const members = new Set(['alice'])
  const store = createPresenceStore(did => members.has(did))
  expect(store.receive('bob', 'b', heartbeat(), now)).toBe(false)
  expect(store.receive('alice', 'a', heartbeat(), now)).toBe(true)
  expect(store.onlineMembers(now)).toEqual(['alice'])
  expect(store.get('alice', now)).toEqual(expect.objectContaining({ activity: 'online', lastSeen: now, nodes: new Set(['a']) }))
  expect(store.nextExpiry()).toBe(now + PRESENCE_TTL_MS)
  expect(store.get('alice', now + PRESENCE_TTL_MS - 1)).toBeDefined()
  expect(store.get('alice', now + PRESENCE_TTL_MS)).toBeUndefined()
  expect(store.prune(now + PRESENCE_TTL_MS)).toBe(true)
  expect(store.nextExpiry()).toBe(Infinity)
  store.receive('alice', 'a', heartbeat(now + PRESENCE_TTL_MS), now + PRESENCE_TTL_MS)
  members.delete('alice')
  expect(store.onlineMembers(now + PRESENCE_TTL_MS)).toEqual([])
  expect(store.prune(now + PRESENCE_TTL_MS)).toBe(true)
})

it('keeps a disconnected person online for grace, never longer than the original TTL', () => {
  const store = createPresenceStore(() => true)
  store.receive('alice', 'a', heartbeat(), now)
  store.disconnect('a', now + 1000)
  const expiry = now + 1000 + PRESENCE_DISCONNECT_GRACE_MS
  expect(store.nextExpiry()).toBe(expiry)
  expect(store.get('alice', expiry - 1)?.nodes.size).toBe(0)
  expect(store.get('alice', expiry)).toBeUndefined()
  store.receive('alice', 'a', heartbeat(expiry + 1), expiry + 1)
  store.disconnect('a', expiry + PRESENCE_TTL_MS)
  expect(store.nextExpiry()).toBe(expiry + 1 + PRESENCE_TTL_MS)
})

it('keeps other nodes of the same DID and uses the latest activity without replay renewal', () => {
  const store = createPresenceStore(() => true)
  store.receive('alice', 'a', heartbeat(now, 'playing'), now)
  store.receive('alice', 'b', heartbeat(now + 1, 'developing'), now + 1)
  expect(store.get('alice', now + 1)).toMatchObject({ activity: 'developing', nodes: new Set(['a', 'b']) })
  expect(store.receive('alice', 'b', heartbeat(now, 'playing'), now + 10)).toBe(false)
  store.disconnect('a', now + 2)
  expect(store.receive('alice', 'a', heartbeat(now, 'playing'), now + 3)).toBe(false)
  store.prune(now + 2 + PRESENCE_DISCONNECT_GRACE_MS)
  expect(store.get('alice', now + 2 + PRESENCE_DISCONNECT_GRACE_MS)).toMatchObject({ activity: 'developing', nodes: new Set(['b']) })
  const later = now + 20_000
  store.receive('alice', 'b', heartbeat(later, 'future-activity'), later)
  expect(store.get('alice', later)?.activity).toBe('online')
  // A node may change its delegation and therefore its person DID.
  store.receive('bob', 'b', heartbeat(later + 1), later + 1)
  expect(store.onlineMembers(later + 1)).toEqual(['bob'])
})

it('clears playing on return or timeout, and develops only while an edit is open', () => {
  const activity = createLocalActivity(now)
  expect(activity.current(now).activity).toBe('online')
  activity.setPlaying(PROJECT_ID, now + 1)
  activity.visibilityChanged(false)
  expect(activity.current(now + 2)).toMatchObject({ activity: 'playing', projectId: PROJECT_ID, since: now + 1 })
  activity.visibilityChanged(true)
  activity.visibilityChanged(false)
  expect(activity.current(now + 3).activity).toBe('online')
  activity.setPlaying(PROJECT_ID, now + 4)
  const edit = activity.startDeveloping(undefined, now + 5)
  expect(activity.current(now + 5)).toMatchObject({ activity: 'developing', since: now + 5 })
  activity.stopDeveloping(edit)
  expect(activity.current(now + 6).activity).toBe('playing')
  expect(activity.current(now + 4 + PRESENCE_PLAY_LIMIT_MS).activity).toBe('online')
})

it('prioritizes manual status over active presence and leaves online to derived activity', () => {
  const manual = { preset: 'resting' as const, setAt: now }
  const playing = { activity: 'playing' as const, since: now }
  expect(activityStatus(manual, playing)).toBe(manual)
  expect(activityStatus(undefined, playing)).toEqual({ preset: 'playing', setAt: now })
  expect(activityStatus(undefined, { activity: 'online', since: now })).toBeUndefined()
})

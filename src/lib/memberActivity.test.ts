import { expect, it } from 'vitest'
import { createDidIdentity } from '../crypto/didIdentity'
import { approve, identities, PROJECT_ID, upsert } from '../test/fixtures'
import { deriveCatalog } from './catalogStore'
import { DAY_MS } from './delegation'
import { memberActivities } from './memberActivity'
import { makeWire } from './wires'

it('classifies each approved person by their latest visible signed action and freshness', async () => {
  const [root, developer, publisher, reviewer, expired] = await identities()
  const dormant = await createDidIdentity()
  const stranger = await createDidIdentity()
  const now = Date.now()
  const ago = (days: number) => now - days * DAY_MS
  const publishedId = crypto.randomUUID()
  const catalog = deriveCatalog(await Promise.all([
    ...[developer, publisher, reviewer, expired, dormant].map(member => approve(root, member, 'member', ago(30))),
    upsert(developer, { createdAt: ago(20), updatedAt: ago(20) }),
    upsert(developer, { createdAt: ago(20), updatedAt: ago(2), rev: 2 }),
    upsert(publisher, { projectId: publishedId, createdAt: ago(1), updatedAt: ago(1) }),
    makeWire(reviewer, { type: 'gdmw:review', projectId: PROJECT_ID, reviewId: crypto.randomUUID(), text: 'Nice!',
      createdAt: ago(4), updatedAt: ago(0.5) }),
    upsert(expired, { projectId: crypto.randomUUID(), createdAt: ago(8), updatedAt: ago(8) }),
    makeWire(root, { type: 'gdmw:profile', displayName: 'Root', updatedAt: ago(3) }),
    upsert(stranger, { projectId: crypto.randomUUID(), createdAt: ago(0), updatedAt: ago(0) }),
  ]), [root.did], now)
  expect(memberActivities(catalog, now)).toEqual([
    { did: reviewer.did, activity: 'reviewing', lastActiveAt: ago(0.5) },
    { did: publisher.did, activity: 'published', lastActiveAt: ago(1) },
    { did: developer.did, activity: 'developing', lastActiveAt: ago(2) },
    { did: root.did, activity: 'idle', lastActiveAt: ago(3) },
    { did: expired.did, activity: 'idle', lastActiveAt: ago(8) },
    { did: dormant.did, activity: 'idle', lastActiveAt: 0 },
  ])
  expect(memberActivities(catalog, now + 8 * DAY_MS).every(member => member.activity === 'idle')).toBe(true)
})

it('counts non-project signed actions toward last activity without misclassifying creation or reviews', async () => {
  const [root, author, reviewer] = await identities()
  const now = Date.now()
  const groupId = crypto.randomUUID()
  const catalog = deriveCatalog(await Promise.all([
    approve(root, author, 'member', now - 10 * DAY_MS),
    approve(root, reviewer, 'member', now - 10 * DAY_MS),
    upsert(author, { createdAt: now - 7 * DAY_MS, updatedAt: now - 7 * DAY_MS }),
    makeWire(reviewer, { type: 'gdmw:review', projectId: PROJECT_ID, reviewId: crypto.randomUUID(), text: 'Nice!',
      createdAt: now - 3 * DAY_MS, updatedAt: now - 3 * DAY_MS }),
  ]), [root.did], now)
  expect(memberActivities(catalog, now)).toMatchObject([
    { did: reviewer.did, activity: 'reviewing' }, { did: author.did, activity: 'published' }, { did: root.did, activity: 'idle' },
  ])
  expect(memberActivities(catalog, now + 1).map(member => member.activity)).toEqual(['idle', 'idle', 'idle'])
  const group = await makeWire(root, { type: 'gdmw:group-upsert', groupId, name: 'Group', members: [author.did], createdAt: now - 100, updatedAt: now - 100, rev: 1 })
  catalog.groups.set(groupId, { record: group, owner: root.did, members: [root.did, author.did], invited: [], declined: [] })
  const membership = await makeWire(author, { type: 'gdmw:group-membership', groupId, joined: true, updatedAt: now - 50 })
  catalog.groupMemberships.set(`${groupId} ${author.did}`, membership)
  const reaction = await makeWire(reviewer, { type: 'gdmw:reaction', projectId: PROJECT_ID, emoji: '👍', active: true, updatedAt: now })
  catalog.reactions.set(PROJECT_ID, { byAuthor: new Map([[reviewer.did, new Map([['👍', reaction]])]]), firstReacted: new Map([['👍', now]]) })
  expect(memberActivities(catalog, now)).toEqual([
    { did: reviewer.did, activity: 'idle', lastActiveAt: now },
    { did: author.did, activity: 'idle', lastActiveAt: now - 50 },
    { did: root.did, activity: 'idle', lastActiveAt: now - 100 },
  ])
})

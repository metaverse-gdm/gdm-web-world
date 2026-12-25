import { beforeEach, expect, it, vi } from 'vitest'
import type { DidIdentity } from '../../crypto/didIdentity'
import { approve, identities, PROJECT_ID, revoke, upsert } from '../../test/fixtures'
import { createRecordStore, deriveCatalog } from '../catalogStore'
import { makeWire, MEMBERS_SCOPE, personId, readRecord } from '../wires'
import type { CatalogRecord, VerifiedRecord } from '../wires'
import { createLibraryRuntime } from './runtime'
import { isSkillFile } from './seal'
import { nextVersion, packSkill, readFrontmatter } from './skillPackage'
import { readZip, writeZip } from './zip'

const blobs = vi.hoisted(() => new Map<string, Uint8Array>())
vi.mock('../mistClient', () => ({
  pinBlob: vi.fn(async (_name: string, bytes: Uint8Array) => {
    const cid = `b${'a'.repeat(50)}${String(blobs.size).replace(/\d/g, digit => 'cdefghijkl'[Number(digit)])}`
    blobs.set(cid, bytes)
    return cid
  }),
  getBlob: vi.fn(async (cid: string) => blobs.get(cid)!),
}))

const GROUP = '7f1b1a3e-6f5b-4c0e-9d43-0f6f0a1f3a10'
const encode = (text: string) => new TextEncoder().encode(text)
const skillZip = (text = '---\nname: farm-route\ndescription: Route\n---\nsecret-steps') =>
  writeZip([{ path: 'SKILL.md', bytes: encode(text) }, { path: 'scripts/run.sh', bytes: encode('echo hi') }])

/** Members share one record store, as if every record had already been synced. */
async function world() {
  const [root, alice, bob, carol, outsider] = await identities()
  const store = createRecordStore<CatalogRecord>()
  function member(identity: DidIdentity) {
    let catalog = deriveCatalog(store.get(), [root.did], Date.now())
    const library = createLibraryRuntime({
      identity, selfId: () => identity.did, catalog: () => catalog, ready: Promise.resolve(), changed: vi.fn(),
      requireMember() { if (!catalog.roles.get(identity.did)) throw new Error('not approved'); return identity.did },
      requireSamePerson(wire, id) { if (personId(wire) !== id) throw new Error('changed') },
      // Every record crosses the wire format before anyone sees it.
      publish: wire => { store.merge([readRecord(JSON.parse(JSON.stringify(wire))) as CatalogRecord]) },
    })
    store.subscribe(() => { catalog = deriveCatalog(store.get(), [root.did], Date.now()); library.refresh() })
    const app = { did: identity.did, library, catalog: () => catalog }
    library.refresh()
    return app
  }
  const at = Date.now() - 10_000
  store.merge([
    await approve(root, alice, 'member', at), await approve(root, bob, 'member', at), await approve(root, carol, 'member', at),
    await upsert(alice, { createdAt: at, updatedAt: at }),
  ])
  let rev = 0
  const group = async (members: DidIdentity[]) => {
    rev++
    store.merge([await makeWire(alice, { type: 'gdmw:group-upsert', groupId: GROUP, name: 'Moon', members: members.map(person => person.did), createdAt: at, updatedAt: at + rev, rev })])
  }
  const join = async (person: DidIdentity, joined = true) => {
    store.merge([await makeWire(person, { type: 'gdmw:group-membership', groupId: GROUP, joined, updatedAt: Date.now() })])
  }
  const records = (type: string) => store.get().filter(record => record.type === type)
  return { root, alice, bob, carol, outsider, store, member, group, join, records }
}
const titles = (app: { library: ReturnType<typeof createLibraryRuntime> }) => app.library.view().threads.map(thread => thread.title)
const thread = (title: string, groupId?: string) => ({ kind: 'guide' as const, title, text: 'body-text', groupId })

beforeEach(() => { blobs.clear(); vi.useRealTimers() })

it('publishes public threads and binds >>n to the replies the writer saw', async () => {
  const { alice, bob, outsider, member } = await world()
  const a = member(alice), b = member(bob), visitor = member(outsider)
  const id = await a.library.createThread({ ...thread('Hello'), projectId: PROJECT_ID })
  await b.library.reply(id, { text: 'first' })
  await a.library.reply(id, { text: '>>2 thanks >>1 >>9' })
  const [view] = visitor.library.view().threads
  expect(view).toMatchObject({ title: 'Hello', projectId: PROJECT_ID, replyCount: 2, lastBy: alice.did })
  expect(view.replies.map(reply => reply.number)).toEqual([2, 3])
  expect([...view.replies[1].refs]).toEqual([[2, view.replies[0].id], [1, id]])
  await expect(visitor.library.reply(id, { text: 'x' })).rejects.toThrow('not approved')

  await b.library.setMark('vote', id, true)
  expect(a.library.view().threads[0]).toMatchObject({ votes: 1, voted: false })
  await b.library.setMark('vote', id, false)
  expect(a.library.view().threads[0].votes).toBe(0)
  await expect(b.library.setMark('pin', id, true)).rejects.toThrow()

  // A deleted reply keeps its number so later references stay correct.
  await expect(a.library.remove('reply', view.replies[0].id)).rejects.toThrow()
  await b.library.remove('reply', view.replies[0].id)
  expect(visitor.library.view().threads[0]).toMatchObject({ replyCount: 1, replies: [{ number: 2, deleted: true, text: '' }, { number: 3 }] })
  await a.library.remove('thread', id)
  expect(titles(visitor)).toEqual([])
})

it('encrypts group threads and replies so that only current members can read them', async () => {
  const { alice, bob, carol, member, group, join, records, store } = await world()
  const a = member(alice), b = member(bob), c = member(carol)
  await group([bob])
  // Every approved member has a device key, but an invitation alone is not membership.
  await vi.waitFor(() => expect(records('gdmw:library-key')).toHaveLength(3))
  await a.library.createThread(thread('Before joining', GROUP))
  const reached = () => records('gdmw:library-grant').flatMap(record => record.type === 'gdmw:library-grant' ? record.wraps.map(wrap => wrap.to) : [])
  expect(reached()).toEqual([alice.did])
  await a.library.remove('thread', a.library.view().threads[0].id)
  await join(bob)
  const id = await a.library.createThread(thread('Raid tonight', GROUP))
  await vi.waitFor(() => expect(titles(b)).toEqual(['Raid tonight']))
  await b.library.reply(id, { text: '>>1 ok-joining' })
  await vi.waitFor(() => expect(a.library.view().threads[0].replies[0]?.text).toBe('>>1 ok-joining'))

  expect(titles(c)).toEqual([])
  expect(c.library.view().waiting.size).toBe(0)
  await expect(c.library.createThread(thread('Let me in', GROUP))).rejects.toThrow()
  const wire = JSON.stringify(store.get())
  for (const secret of ['Raid tonight', 'body-text', 'ok-joining']) expect(wire).not.toContain(secret)
})

it('keeps members-only threads, replies and skills to approved members', async () => {
  const { root, alice, bob, outsider, member, group, join, records, store } = await world()
  const a = member(alice), b = member(bob), visitor = member(outsider), admin = member(root)
  await group([bob])
  await join(bob)
  await vi.waitFor(() => expect(records('gdmw:library-key')).toHaveLength(3))
  const id = await a.library.createThread(thread('For members', MEMBERS_SCOPE))
  await vi.waitFor(() => expect(titles(b)).toEqual(['For members']))
  await b.library.reply(id, { text: 'members-reply' })
  await b.library.setMark('vote', id, true)
  await vi.waitFor(() => expect(a.library.view().threads[0]).toMatchObject({ groupId: MEMBERS_SCOPE, votes: 1, replies: [{ text: 'members-reply' }] }))
  // No one owns this scope, so only an administrator pins.
  expect(a.library.canPin(MEMBERS_SCOPE)).toBe(false)
  await expect(a.library.setMark('pin', id, true)).rejects.toThrow()
  await vi.waitFor(() => expect(titles(admin)).toEqual(['For members']))
  await admin.library.setMark('pin', id, true)
  expect(b.library.view().threads[0].pinned).toBe(true)

  await expect(a.library.addSkill(await skillZip(), { threadId: id })).rejects.toThrow('メンバー限定')
  const shared = await a.library.addSkill(await skillZip(), { threadId: id, groupId: MEMBERS_SCOPE })
  const narrower = await a.library.addSkill(await skillZip(), { threadId: id, groupId: GROUP })
  await vi.waitFor(() => expect(b.library.view().skills.map(skill => skill.id).sort()).toEqual([shared.id, narrower.id].sort()))
  expect((await b.library.readSkill(shared.id)).fileName).toBe('farm-route-1.0.0.zip')
  const secret = await a.library.createThread(thread('Group plan', GROUP))
  await expect(a.library.addSkill(await skillZip(), { threadId: secret, groupId: MEMBERS_SCOPE })).rejects.toThrow('グループ限定')

  expect(visitor.library.view()).toMatchObject({ threads: [], skills: [] })
  expect(visitor.library.view().waiting.size).toBe(0)
  await expect(visitor.library.createThread(thread('Let me in', MEMBERS_SCOPE))).rejects.toThrow('not approved')
  const wire = JSON.stringify(store.get())
  for (const text of ['For members', 'body-text', 'members-reply', 'farm-route']) expect(wire).not.toContain(text)

  // Losing approval closes what was open and changes the key for later posts.
  const keyOf = (threadId: string) => a.catalog().library!.threads.get(threadId)!.sealed!.keyId
  store.merge([await revoke(root, bob, Date.now())])
  expect(titles(b)).toEqual([])
  const later = await a.library.createThread(thread('After', MEMBERS_SCOPE))
  expect(keyOf(later)).not.toBe(keyOf(id))
  // A newly approved person receives earlier posts from a member who is online.
  store.merge([await approve(root, outsider, 'member', Date.now())])
  await vi.waitFor(() => expect(titles(visitor).sort()).toEqual(['After', 'For members']), { timeout: 12_000, interval: 100 })
}, 15_000)

it('changes the key after a member leaves and hands earlier posts to a newcomer', async () => {
  const { alice, bob, carol, member, group, join, records } = await world()
  const a = member(alice), b = member(bob)
  await group([bob])
  await join(bob)
  await vi.waitFor(() => expect(records('gdmw:library-key')).toHaveLength(2))
  await a.library.createThread(thread('Before', GROUP))
  await vi.waitFor(() => expect(titles(b)).toEqual(['Before']))
  const keyOf = (title: string) => {
    const found = a.library.view().threads.find(entry => entry.title === title)!
    return a.catalog().library!.threads.get(found.id)!.sealed!.keyId
  }
  await a.library.createThread(thread('Same key', GROUP))
  expect(keyOf('Same key')).toBe(keyOf('Before'))

  await group([carol])
  // The key is still in memory, but the group is closed to the former member.
  expect(titles(b)).toEqual([])
  await a.library.createThread(thread('After', GROUP))
  expect(keyOf('After')).not.toBe(keyOf('Before'))
  const grants = records('gdmw:library-grant').filter(record => record.type === 'gdmw:library-grant' && record.keyId === keyOf('After'))
  expect(JSON.stringify(grants)).not.toContain(bob.did)

  await join(carol)
  const c = member(carol)
  await vi.waitFor(() => expect(c.library.view().waiting.get(GROUP)).toBe(3))
  await vi.waitFor(() => expect(titles(c).sort()).toEqual(['After', 'Before', 'Same key']), { timeout: 12_000, interval: 100 })
}, 15_000)

it('ignores keys and posts from people outside the group', async () => {
  const { alice, bob, carol, member, group, join, records, store } = await world()
  const a = member(alice), b = member(bob)
  await group([bob])
  await join(bob)
  await vi.waitFor(() => expect(records('gdmw:library-key')).toHaveLength(2))
  await a.library.createThread(thread('Real', GROUP))
  const real = records('gdmw:library-thread')[0]
  if (real.type !== 'gdmw:library-thread') throw new Error()
  // A copied body signed by someone else neither opens nor counts.
  const copy = { type: 'gdmw:library-thread' as const, threadId: crypto.randomUUID(), createdAt: real.createdAt, sealed: real.sealed! }
  store.merge([await makeWire(carol, copy) as VerifiedRecord as CatalogRecord, await makeWire(bob, copy) as VerifiedRecord as CatalogRecord])
  await vi.waitFor(() => expect(titles(b)).toEqual(['Real']))
  // An outsider claiming to have delivered the key cannot take it away from a member, only force a new one.
  const grant = records('gdmw:library-grant')[0]
  if (grant.type !== 'gdmw:library-grant') throw new Error()
  store.merge([await makeWire(carol, { type: 'gdmw:library-grant', groupId: GROUP, keyId: grant.keyId, epk: grant.epk, wraps: grant.wraps, createdAt: Date.now() })])
  await a.library.createThread(thread('Next', GROUP))
  await vi.waitFor(() => expect(titles(b).sort()).toEqual(['Next', 'Real']))
})

it('hides posts of people who lost their approval', async () => {
  const { root, alice, bob, member, store } = await world()
  const a = member(alice), b = member(bob)
  await b.library.createThread(thread('Bye'))
  expect(titles(a)).toEqual(['Bye'])
  store.merge([await revoke(root, bob, Date.now())])
  expect(titles(a)).toEqual([])
})

it('versions skills, encrypts group files and keeps skills from group threads inside the group', async () => {
  const { alice, bob, carol, member, group, join, records } = await world()
  const a = member(alice), b = member(bob), c = member(carol)
  await group([bob])
  await join(bob)
  await vi.waitFor(() => expect(records('gdmw:library-key')).toHaveLength(3))
  const source = await a.library.createThread(thread('Route', GROUP))
  await expect(a.library.addSkill(await skillZip(), { threadId: source })).rejects.toThrow('グループ限定')
  const first = await a.library.addSkill(await skillZip(), { threadId: source, groupId: GROUP })
  const second = await a.library.addSkill(await skillZip('---\nname: farm-route\nversion: 2.0.0\n---\nsecret-steps'), { threadId: source, groupId: GROUP })
  expect(first).toMatchObject({ name: 'farm-route', version: '1.0.0' })
  expect(second).toEqual({ id: first.id, name: 'farm-route', version: '2.0.0' })
  await vi.waitFor(() => expect(b.library.view().skills).toMatchObject([{ version: '2.0.0', threadId: source, groupId: GROUP, downloads: 0 }]))
  expect(c.library.view().skills).toEqual([])
  expect(JSON.stringify(records('gdmw:library-skill'))).not.toContain('farm-route')
  for (const bytes of blobs.values()) {
    expect(isSkillFile(bytes)).toBe(true)
    // An unencrypted ZIP would show its file names.
    expect(new TextDecoder('latin1').decode(bytes)).not.toContain('SKILL.md')
  }
  const { fileName, bytes } = await b.library.readSkill(first.id)
  expect(fileName).toBe('farm-route-2.0.0.zip')
  expect((await readZip(bytes)).map(file => file.path)).toEqual(['farm-route/SKILL.md', 'farm-route/scripts/run.sh'])
  await b.library.countDownload(first.id)
  await b.library.countDownload(first.id)
  expect(a.library.view().skills[0].downloads).toBe(1)

  const open = await a.library.addSkill(await skillZip(), {})
  expect(open.id).not.toBe(first.id)
  expect(c.library.view().skills).toMatchObject([{ id: open.id, version: '1.0.0' }])
  for (const [cid, stored] of blobs) blobs.set(cid, stored.map((byte, index) => index === stored.length - 1 ? byte ^ 1 : byte))
  await expect(b.library.readSkill(first.id)).rejects.toThrow()
  await expect(c.library.readSkill(open.id)).rejects.toThrow()
})

it('rejects malformed library records', async () => {
  const { alice } = await world()
  const base = { type: 'gdmw:library-thread' as const, threadId: crypto.randomUUID(), createdAt: Date.now() }
  const body = { kind: 'guide' as const, title: 'T', text: 'x' }
  const sealed = { groupId: GROUP, keyId: 'a'.repeat(32), iv: 'a'.repeat(16), data: 'abcd' }
  await expect(makeWire(alice, { ...base, body })).resolves.toBeTruthy()
  for (const bad of [{}, { body, sealed }, { body: { ...body, title: ' T' } }, { body: { ...body, kind: 'spam' } }, { sealed: { ...sealed, title: 'leak' } }]) {
    await expect(makeWire(alice, { ...base, ...bad } as never)).rejects.toThrow()
  }
  // A public skill must not pretend to be protected.
  const skill = { type: 'gdmw:library-skill' as const, skillId: crypto.randomUUID(), file: 'b'.repeat(50), createdAt: 5, updatedAt: 5, rev: 1,
    body: { name: 'a', description: '', version: '1.0.0', sha256: 'a'.repeat(64), size: 5 } }
  await expect(makeWire(alice, skill)).resolves.toBeTruthy()
  await expect(makeWire(alice, { ...skill, body: { ...skill.body, key: 'a'.repeat(43) } })).rejects.toThrow()
})

it('repacks skills under their name and refuses unsafe archives', async () => {
  const nested = await writeZip([{ path: 'x/SKILL.md', bytes: encode('---\nname: "my-skill"\ndescription: >\n  Two\n  lines\nmetadata:\n  version: 1.2.0\n---\n') },
    { path: 'x/a.txt', bytes: encode('a') }, { path: '__MACOSX/x/._a', bytes: encode('') }])
  const packed = await packSkill(nested)
  expect(packed).toMatchObject({ name: 'my-skill', description: 'Two lines', version: '1.2.0' })
  expect((await readZip(packed.bytes)).map(file => file.path)).toEqual(['my-skill/SKILL.md', 'my-skill/a.txt'])
  for (const files of [[{ path: '../SKILL.md', bytes: encode('---\nname: a\n---\n') }], [{ path: 'README.md', bytes: encode('') }],
    [{ path: 'SKILL.md', bytes: encode('---\nname: $(rm)\n---\n') }]]) await expect(packSkill(await writeZip(files))).rejects.toThrow('SKILL.md')
  await expect(packSkill(encode('not a zip'))).rejects.toThrow('SKILL.md')
  await expect(packSkill(await writeZip([{ path: 'SKILL.md', bytes: encode('---\nname: big\n---\n') }, { path: 'big', bytes: new Uint8Array(5 * 1024 * 1024) }]))).rejects.toThrow()
  expect(readFrontmatter('no frontmatter')).toEqual({})
  expect([nextVersion(undefined, undefined), nextVersion('1.0.9', undefined), nextVersion('1.0.0', '1.1.0'), nextVersion('2.0.0', '1.1.0')])
    .toEqual(['1.0.0', '1.0.10', '1.1.0', '2.0.1'])
})

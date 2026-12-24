import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ROOT_ADMIN_DIDS } from '../config'
import type { DidIdentity } from '../crypto/didIdentity'
import { createBrowserStorage, webp } from '../test/browserStorage'
import { approve, identities, projectFields, revoke } from '../test/fixtures'
import { deriveCatalog, sealedState } from './catalogStore'
import { coverFor } from './cover'
import { getImageBlob } from './imageBlobs'
import { createGroupKey, isSkillFile, sealBody } from './library/seal'
import { createNetwork } from './network'
import { createRuntime } from './runtime'
import type { Runtime } from './runtime'
import { noteWorks } from './standin/standinNotes'
import { isCatalog, isRecord, makeWire, MEMBERS_SCOPE, openedProject, readRecord, validSealedProjectBody } from './wires'
import type { CatalogRecord, ProjectFields, SealedProjectRecord, Verified, VerifiedRecord } from './wires'

const mist = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof import('../test/browserStorage').createBrowserStorage> }))
vi.mock('../config', async importOriginal => ({ ...await importOriginal<typeof import('../config')>(), ROOT_ADMIN_DIDS: [] }))
vi.mock('./mistClient', () => ({
  createIdentityRecovery: () => ({ start: vi.fn(), setPeerAvailable: vi.fn(), dispose: vi.fn() }),
  catalogReplica: { read: async () => null, write: async () => {} },
  opfsReplica: () => ({ read: async () => null, write: async () => {} }),
  addBlob: (name: string, bytes: Uint8Array) => mist.current.addBlob(name, bytes),
  pinBlob: (name: string, bytes: Uint8Array) => mist.current.pinBlob(name, bytes),
  getBlob: (cid: string) => mist.current.getBlob(cid),
  isPinnedBlob: async () => false,
}))
vi.mock('./network', () => ({ createNetwork: vi.fn() }))
vi.mock('./vault/controllers', () => ({ createSharedVault: () => ({ panel: { restoreNow: vi.fn() }, dispose: vi.fn() }) }))

type NetworkOptions = Parameters<typeof createNetwork>[0]
const GROUP = '7f1b1a3e-6f5b-4c0e-9d43-0f6f0a1f3a10'
const online = new Map<Runtime, NetworkOptions>()
let wires: VerifiedRecord[] = []
/** Everything crosses the wire format, as between real peers. */
const reread = (wire: Verified) => readRecord(JSON.parse(JSON.stringify(wire)))
let nextOptions: NetworkOptions

beforeEach(() => {
  localStorage.clear()
  ROOT_ADMIN_DIDS.length = 0
  wires = []
  mist.current = createBrowserStorage()
  vi.mocked(createNetwork).mockImplementation(options => {
    nextOptions = options
    return { start: vi.fn(), sendProfile: vi.fn(), isWriter: () => false, dispose: vi.fn(), retry: vi.fn(), isPeer: () => true, avatarPeers: () => [],
      send(_to: string | null, wire: Verified) {
        if (!isRecord(wire)) return
        const received = reread(wire)
        // Peers drop what does not verify, so a readable copy must never get this far.
        expect(received).toBeDefined()
        wires.push(received!)
        for (const peer of online.values()) if (peer !== options) peer.receive([received!], true)
      } } as unknown as ReturnType<typeof createNetwork>
  })
})
afterEach(() => { for (const app of online.keys()) app.dispose(); online.clear(); vi.useRealTimers() })

async function join(identity: DidIdentity) {
  localStorage.clear()
  localStorage.setItem('gdm-world-did-identity-v1', JSON.stringify(identity))
  const app = await createRuntime()
  expect(app.getSelf().id).toBe(identity.did)
  online.set(app, nextOptions)
  nextOptions.receive(wires, false)
  return app
}
function add(...records: VerifiedRecord[]) {
  wires.push(...records)
  for (const peer of online.values()) peer.receive(records, true)
}
/** Alice, Bob and Carol are approved; Alice and Bob share a group; the visitor is not approved. */
async function world() {
  const [root, alice, bob, carol, visitor] = await identities()
  ROOT_ADMIN_DIDS.push(root.did)
  const at = Date.now() - 60_000
  add(await approve(root, alice, 'member', at), await approve(root, bob, 'member', at), await approve(root, carol, 'member', at),
    await makeWire(alice, { type: 'gdmw:group-upsert', groupId: GROUP, name: 'Moon', members: [bob.did], createdAt: at, updatedAt: at, rev: 1 }),
    await makeWire(bob, { type: 'gdmw:group-membership', groupId: GROUP, joined: true, updatedAt: at }))
  const apps = { alice: await join(alice), bob: await join(bob), carol: await join(carol), visitor: await join(visitor) }
  await vi.waitFor(() => expect(wires.filter(wire => wire.type === 'gdmw:library-key')).toHaveLength(3))
  return { root, ids: { alice, bob, carol, visitor }, ...apps }
}
const title = (app: Runtime, id: string) => app.getCatalog().projects.get(id)?.title
const stateOf = (app: Runtime, id: string) => sealedState(app.getCatalog(), id, app.getSelf().id)
const sees = (app: Runtime, id: string, expected: string) => vi.waitFor(() => expect(title(app, id)).toBe(expected))
const secret: ProjectFields = { ...projectFields, title: 'Hidden title', summary: 'Hidden summary', description: 'Hidden text', url: 'https://hidden.example/' }

it('shares members-only works, their images and their reviews with approved members only', async () => {
  const { alice, bob, carol, visitor } = await world()
  const plain = webp(7)
  const upload = await mist.current.pinBlob('gdm-world-media', plain)
  const id = await alice.saveProject({ ...secret, visibility: 'members', media: [{ cid: upload, thumb: upload }] })
  expect(alice.getCatalog().projects.get(id)).toMatchObject({ title: 'Hidden title', visibility: 'members' })
  await sees(bob, id, 'Hidden title')
  await sees(carol, id, 'Hidden title')
  expect(title(visitor, id)).toBeUndefined()
  expect(stateOf(visitor, id)).toBe('restricted')

  await bob.saveReview(id, 'Hidden review')
  await vi.waitFor(() => expect(alice.getCatalog().reviews.get(id)?.map(review => review.text)).toEqual(['Hidden review']))
  expect(bob.getCatalog().reviews.get(id)).toHaveLength(1)
  expect(visitor.getCatalog().reviews.get(id)).toBeUndefined()

  const sent = JSON.stringify(wires)
  for (const text of ['Hidden title', 'Hidden summary', 'Hidden text', 'hidden.example', 'Hidden review', upload]) expect(sent).not.toContain(text)

  const [image] = bob.getCatalog().projects.get(id)!.media!
  if (!('cid' in image)) throw new Error('expected an uploaded image')
  expect(isSkillFile(await mist.current.getBlob(image.cid))).toBe(true)
  expect(await getImageBlob(image.cid)).toEqual(plain)
  // Preview services must not learn the address, and stand-ins must not talk about the work.
  expect(coverFor({ ...secret, visibility: 'members' })).toEqual({ projectUrl: undefined })
  expect(noteWorks(bob.getCatalog(), alice.getSelf().id)).toEqual([])

  // An edit keeps the image that is already encrypted, and is never missing in between.
  const missing = vi.fn()
  alice.subscribe(() => { if (!alice.getCatalog().projects.has(id)) missing() })
  bob.subscribe(() => { if (!bob.getCatalog().projects.has(id)) missing() })
  const { media } = alice.getCatalog().projects.get(id)!
  await alice.saveProject({ ...secret, title: 'Hidden edit', visibility: 'members', media }, id)
  await sees(bob, id, 'Hidden edit')
  expect(bob.getCatalog().projects.get(id)!.media).toEqual(media)
  expect(missing).not.toHaveBeenCalled()

  await alice.deleteProject(id)
  expect(title(bob, id)).toBeUndefined()
  expect(stateOf(bob, id)).toBeUndefined()
})

it('limits group works to current members and stops using a key a former member has', async () => {
  const { alice, bob, carol, visitor } = await world()
  await expect(alice.saveProject({ ...secret, visibility: 'group' })).rejects.toThrow('参加しているグループ')
  await expect(carol.saveProject({ ...secret, visibility: 'group', groupId: GROUP })).rejects.toThrow('参加しているグループ')
  expect(wires.some(wire => wire.type.startsWith('gdmw:project'))).toBe(false)

  const id = await alice.saveProject({ ...secret, visibility: 'group', groupId: GROUP })
  await sees(bob, id, 'Hidden title')
  expect(bob.groupFor(bob.getCatalog().projects.get(id)!)?.record.name).toBe('Moon')
  for (const app of [carol, visitor]) {
    expect(title(app, id)).toBeUndefined()
    expect(stateOf(app, id)).toBe('restricted')
  }
  const own = await bob.saveProject({ ...secret, title: 'By Bob', visibility: 'group', groupId: GROUP })
  await sees(alice, own, 'By Bob')

  await bob.setGroupMembership(GROUP, false)
  expect(title(bob, id)).toBeUndefined()
  // Authors keep their own work, while the group no longer lists it.
  expect(title(bob, own)).toBe('By Bob')
  expect(title(alice, own)).toBeUndefined()

  const keyOf = () => alice.getCatalog().sealed!.projects.get(id)!.sealed.keyId
  const before = keyOf()
  await alice.saveProject({ ...secret, title: 'After Bob', visibility: 'group', groupId: GROUP }, id)
  expect(keyOf()).not.toBe(before)
  const reached = wires.flatMap(wire => wire.type === 'gdmw:library-grant' && wire.keyId === keyOf() ? wire.wraps.map(wrap => wrap.to) : [])
  expect(reached).toEqual([alice.getSelf().id])
})

it('withdraws a public work from clients that do not know limited ones, and can publish it again', async () => {
  const { alice, bob, visitor } = await world()
  const plain = webp(3)
  const upload = await mist.current.pinBlob('gdm-world-media', plain)
  const id = await alice.saveProject({ ...projectFields, media: [{ cid: upload }] })
  expect(title(visitor, id)).toBe(projectFields.title)
  await bob.saveReview(id, 'Public review')

  await alice.saveProject({ ...secret, visibility: 'members', media: [{ cid: upload }] }, id)
  await sees(bob, id, 'Hidden title')
  expect(title(visitor, id)).toBeUndefined()
  const known = wires.filter((wire): wire is CatalogRecord => isCatalog(wire) && wire.type !== 'gdmw:project-sealed')
  expect(deriveCatalog(known, ROOT_ADMIN_DIDS, Date.now()).projects.has(id)).toBe(false)
  expect(bob.getCatalog().reviews.get(id)?.map(review => review.text)).toEqual(['Public review'])

  const { media } = alice.getCatalog().projects.get(id)!
  expect(media).not.toEqual([{ cid: upload }])
  await alice.saveProject({ ...projectFields, title: 'Open again', media }, id)
  expect(title(visitor, id)).toBe('Open again')
  expect(visitor.getCatalog().projects.get(id)).not.toHaveProperty('visibility')
  expect(visitor.getCatalog().projects.get(id)!.media).toEqual([{ cid: upload }])
  expect(await mist.current.getBlob(upload)).toEqual(plain)
})

it('hands the key to a member approved later and closes works to a revoked one', async () => {
  const { alice, bob, visitor, root, ids } = await world()
  const id = await alice.saveProject({ ...secret, visibility: 'members' })
  await sees(bob, id, 'Hidden title')
  add(await approve(root, ids.visitor, 'member', Date.now()))
  expect(stateOf(visitor, id)).toBe('waiting')
  await vi.waitFor(() => expect(title(visitor, id)).toBe('Hidden title'), { timeout: 12_000, interval: 100 })

  add(await revoke(root, ids.bob, Date.now()))
  expect(title(bob, id)).toBeUndefined()
  const before = alice.getCatalog().sealed!.projects.get(id)!.sealed.keyId
  await alice.saveProject({ ...secret, visibility: 'members' }, id)
  expect(alice.getCatalog().sealed!.projects.get(id)!.sealed.keyId).not.toBe(before)
}, 15_000)

it('explains when the content does not fit into a sealed record', async () => {
  const { alice } = await world()
  const long = { title: '長'.repeat(100), summary: '長'.repeat(240), description: '長'.repeat(4000) }
  await expect(alice.saveProject({ ...projectFields, ...long, lang: 'ja', translations: { en: long, zh: long },
    recruitment: { roles: [], description: '長'.repeat(1000) }, visibility: 'members' })).rejects.toThrow('長すぎます')
  expect(wires.some(wire => wire.type === 'gdmw:project-sealed')).toBe(false)
})

it('ignores forged scopes and bodies that point at readable images', async () => {
  const { alice, ids } = await world()
  add(await makeWire(ids.carol, { type: 'gdmw:group-upsert', groupId: MEMBERS_SCOPE, name: 'Fake', members: [], createdAt: 5, updatedAt: 5, rev: 1 }))
  expect(alice.getCatalog().groups.has(MEMBERS_SCOPE)).toBe(false)

  const payload = { type: 'gdmw:project-sealed' as const, projectId: crypto.randomUUID(), createdAt: 9, updatedAt: 9, rev: 1 }
  const seal = async (scope: string) => {
    const key = await createGroupKey(scope)
    return makeWire(ids.alice, { ...payload, sealed: await sealBody(key, { type: payload.type, id: payload.projectId, fromId: ids.alice.did, createdAt: 9 }, {}) })
  }
  const record: SealedProjectRecord = await seal(MEMBERS_SCOPE)
  const fields = { ...projectFields, media: [{ cid: 'b'.repeat(50) }] }
  expect(validSealedProjectBody({ fields: projectFields }, record)).toBe(true)
  expect(validSealedProjectBody({ fields }, record)).toBe(false)
  expect(validSealedProjectBody({ fields: projectFields }, await seal(GROUP))).toBe(false)
  // An opened copy cannot be passed on as a public record.
  expect(reread(openedProject(record, projectFields))).toBeUndefined()
})

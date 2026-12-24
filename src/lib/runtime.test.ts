import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { acceptProfileRecord, buildProfileEnvelope, publishSharedProfile, readSharedProfile } from '@tik-choco/mistseed/profile'
import { ROOT_ADMIN_DIDS } from '../config'
import { ensureDidIdentity } from '../crypto/didIdentity'
import { approve, identities, PROJECT_ID, revoke, upsert } from '../test/fixtures'
import { createLocalPreferences } from './localPreferences'
import { addBlob, catalogReplica, getBlob, pinBlob } from './mistClient'
import { createNetwork } from './network'
import { createRuntime } from './runtime'
import { utcDay } from './statsDays'
import { makeWire, readRecord } from './wires'
import type { Runtime } from './runtime'
import type { ConfirmRequest, JsonObject } from '@tik-choco/mistlib-mcp'
import { createProjectWriter } from './mcp/write'
import { getProfile } from './identity'
import { defaultStandIn } from './standin/standin'
import { prepareVrmFile } from './identity/vrmSettings'
import { getVrmRef } from './identity/sharedAvatars'
import { modernVrm } from '../test/vrm'

vi.mock('../config', async importOriginal => ({
  ...await importOriginal<typeof import('../config')>(), ROOT_ADMIN_DIDS: [],
}))
vi.mock('./mistClient', () => ({
  createIdentityRecovery: () => ({ start: vi.fn(), setPeerAvailable: vi.fn(), dispose: vi.fn() }),
  catalogReplica: { read: vi.fn(), write: vi.fn() },
  opfsReplica: () => ({ read: async () => null, write: async () => {} }),
  addBlob: vi.fn(), getBlob: vi.fn(), pinBlob: vi.fn(), isPinnedBlob: vi.fn(async () => false),
}))
vi.mock('./network', () => ({
  createNetwork: vi.fn(() => ({ start: vi.fn(), send: vi.fn(), sendProfile: vi.fn(), isWriter: () => false, dispose: vi.fn() })),
}))
vi.mock('./vault/controllers', () => ({
  createSharedVault: () => ({ panel: {}, dispose: vi.fn() }),
}))

let runtime: Runtime | undefined
const blobs = new Map<string, Uint8Array>()
beforeEach(() => {
  localStorage.clear()
  ROOT_ADMIN_DIDS.length = 0
  vi.clearAllMocks()
  vi.mocked(catalogReplica.read).mockResolvedValue(null)
  blobs.clear()
  vi.mocked(getBlob).mockImplementation(async cid => blobs.get(cid) ?? new Uint8Array())
  vi.mocked(pinBlob).mockImplementation(async (_name, bytes) => {
    const cid = `test-cid-${blobs.size}`
    blobs.set(cid, bytes)
    return cid
  })
})
afterEach(() => { runtime?.dispose(); runtime = undefined })

const network = () => vi.mocked(createNetwork)
const receive = () => network().mock.calls.at(-1)![0].receive
const sent = () => vi.mocked(network().mock.results.at(-1)!.value.send)
/** Approved members also publish the key of their device, whenever that is ready. */
const sentRecords = () => (sent().mock.calls as [unknown, { type: string }][]).map(([, wire]) => wire).filter(wire => wire.type !== 'gdmw:library-key')
const sentProfiles = () => vi.mocked(network().mock.results.at(-1)!.value.sendProfile)

it('keeps the owner receipt local and applies a signed moderator block through the live catalog', async () => {
  const [root] = await identities()
  ROOT_ADMIN_DIDS.push(root.did)
  const app = runtime = await createRuntime(), did = app.getSelf().id
  const draft = await prepareVrmFile(new File([modernVrm()], 'own.vrm'))
  const consent = { rights: true, attested: true, standin: false }
  await expect(app.vrm.save(draft, consent)).rejects.toThrow()
  expect(addBlob).not.toHaveBeenCalled()
  receive()([await approve(root, app.identity, 'member', 1)], false)
  vi.mocked(addBlob).mockResolvedValue('owned-sealed-cid')
  await app.vrm.save(draft, consent)
  const receipt = app.vrm.own()!
  expect(getVrmRef(did, app.getCatalog())).toBe(receipt.vrmRef)
  expect(JSON.stringify(network().mock.calls.at(-1)![0].snapshot())).not.toContain(receipt.vrmRef)
  expect(sentProfiles()).not.toHaveBeenCalled()
  await expect(app.blockAvatar({ sha256: receipt.sha256 })).rejects.toThrow()
  receive()([await approve(root, app.identity, 'admin', 2)], false)
  await app.blockAvatar({ sha256: receipt.sha256 })
  expect(getVrmRef(did, app.getCatalog())).toBeUndefined()
  expect(app.getCatalog().avatarBlocks.has(receipt.sha256)).toBe(true)
  expect(app.vrm.own()).toEqual(receipt)
  await expect(app.vrm.save(draft, consent)).rejects.toThrow()
  expect(addBlob).toHaveBeenCalledTimes(1)
  app.vrm.remove()
  expect(app.vrm.own()).toBeNull()
  expect(app.getCatalog().sharedAvatars?.has(did)).toBe(false)
})

it('publishes only approved members’ own signed stand-in settings and retains the disabled winner', async () => {
  const [root] = await identities()
  ROOT_ADMIN_DIDS.push(root.did)
  const app = runtime = await createRuntime()
  const fields = { ...defaultStandIn(), enabled: true, persona: 'Friendly', pack: ['Hello!'] }
  await expect(app.setStandin(fields)).rejects.toThrow()
  receive()([await approve(root, app.identity, 'member', Date.now())], false)
  expect(app.getCatalog().standins.size).toBe(0)
  await app.setStandin(fields)
  const first = app.getCatalog().standins.get(app.getSelf().id)!
  expect(first).toMatchObject(fields)
  expect(readRecord(JSON.parse(JSON.stringify(first)))).toEqual(first)
  expect(sent()).toHaveBeenLastCalledWith(null, first)
  await app.setStandin(defaultStandIn())
  const latest = app.getCatalog().standins.get(app.getSelf().id)!
  expect(latest.enabled).toBe(false)
  expect(latest.updatedAt).toBeGreaterThan(first.updatedAt)
  expect(sent()).toHaveBeenLastCalledWith(null, latest)
  receive()([first], true)
  expect(app.getCatalog().standins.get(app.getSelf().id)).toEqual(latest)
})

it('signs approved visitor notes, validates work ownership and prevents cooldown bypass through deletion', async () => {
  const [root, owner, other] = await identities()
  ROOT_ADMIN_DIDS.push(root.did)
  const app = runtime = await createRuntime()
  const now = Date.now()
  receive()([await approve(root, owner, 'member', 1), await approve(root, other, 'member', 1),
    await makeWire(owner, { type: 'gdmw:standin', ...defaultStandIn(), enabled: true, updatedAt: now }),
    await upsert(other)], false)
  await expect(app.leaveStandinNote(owner.did, 'Hi')).rejects.toThrow()
  receive()([await approve(root, app.identity, 'member', 1)], false)
  await expect(app.leaveStandinNote(owner.did, 'Hi', PROJECT_ID)).rejects.toThrow()
  expect(app.canLeaveStandinNote(owner.did)).toBe(true)
  await app.leaveStandinNote(owner.did, 'Hi')
  const note = app.getCatalog().standinNotes.get(owner.did)![0]
  expect(note.text).toBe('Hi')
  expect(sent()).toHaveBeenLastCalledWith(null, note)
  await app.deleteStandinNote(owner.did, note.signature)
  expect(app.getCatalog().standinNotes.get(owner.did)).toBeUndefined()
  expect(sent()).toHaveBeenLastCalledWith(null, expect.objectContaining({ type: 'gdmw:standin-note-delete', noteSignature: note.signature }))
  expect(app.canLeaveStandinNote(owner.did)).toBe(false)
  await expect(app.leaveStandinNote(owner.did, 'Again')).rejects.toThrow()
})

it('publishes member emoji reactions, reviews, edits and deletion through signed catalog history', async () => {
  const [root, other] = await identities()
  ROOT_ADMIN_DIDS.push(root.did)
  const app = runtime = await createRuntime()
  receive()([await approve(root, other, 'member', 2), await upsert(other)], false)
  await expect(app.setReaction(PROJECT_ID, '👍', true)).rejects.toThrow()
  await expect(app.saveReview(PROJECT_ID, 'Nice')).rejects.toThrow()
  receive()([await approve(root, app.identity, 'member', 2)], false)
  await expect(app.setReaction(PROJECT_ID, '👍👍', true)).rejects.toThrow()
  await app.setReaction(PROJECT_ID, '👍', true)
  expect(app.getProjectReactions(PROJECT_ID)).toEqual([{ emoji: '👍', count: 1, mine: true }])
  expect(sent()).toHaveBeenLastCalledWith(null, expect.objectContaining({ type: 'gdmw:reaction', emoji: '👍', active: true }))
  await app.setReaction(PROJECT_ID, '👍', false)
  expect(app.getProjectReactions(PROJECT_ID)).toEqual([])
  await app.saveReview(PROJECT_ID, 'Nice')
  const original = app.getCatalog().reviews.get(PROJECT_ID)![0]
  await app.saveReview(PROJECT_ID, 'Even better', original.reviewId)
  expect(app.getCatalog().reviews.get(PROJECT_ID)).toEqual([expect.objectContaining({ text: 'Even better', createdAt: original.createdAt })])
  const foreign = await makeWire(other, { type: 'gdmw:review', projectId: PROJECT_ID, reviewId: crypto.randomUUID(), text: 'Foreign', createdAt: 30, updatedAt: 30 })
  receive()([foreign], true)
  await expect(app.saveReview(PROJECT_ID, 'Stolen', foreign.reviewId)).rejects.toThrow()
  await expect(app.deleteReview(PROJECT_ID, foreign.reviewId, other.did)).rejects.toThrow()
  await app.deleteReview(PROJECT_ID, original.reviewId, app.getSelf().id)
  expect(app.getCatalog().reviews.get(PROJECT_ID)).toEqual([foreign])
  expect(sent()).toHaveBeenLastCalledWith(null, expect.objectContaining({ type: 'gdmw:review-delete', reviewId: original.reviewId }))
  receive()([await approve(root, app.identity, 'admin', 3)], false)
  await app.deleteReview(PROJECT_ID, foreign.reviewId, other.did)
  expect(app.getCatalog().reviews.has(PROJECT_ID)).toBe(false)
})

it('publishes and updates a project without a URL as a signed catalog record', async () => {
  const [root] = await identities()
  ROOT_ADMIN_DIDS.push(root.did)
  const app = runtime = await createRuntime()
  receive()([await approve(root, app.identity, 'member', Date.now())], false)
  const fields = { title: 'Game', summary: 'Fun', description: '', tags: [] }
  const id = await app.saveProject(fields)
  const first = app.getCatalog().projects.get(id)!
  expect(first).not.toHaveProperty('url')
  expect(readRecord(JSON.parse(JSON.stringify(first)))).toEqual(first)
  await app.saveProject({ ...fields, url: 'https://example.com/game' }, id)
  expect(app.getCatalog().projects.get(id)?.url).toBe('https://example.com/game')
  await app.saveProject(fields, id)
  expect(app.getCatalog().projects.get(id)).toMatchObject({ rev: 3 })
  expect(app.getCatalog().projects.get(id)).not.toHaveProperty('url')
  await expect(app.saveProject({ ...fields, url: 'not a URL' }, id)).rejects.toThrow()
})

it('uses the same signed Runtime publication for approved MCP creation and patches', async () => {
  const [root, other] = await identities()
  ROOT_ADMIN_DIDS.push(root.did)
  const app = runtime = await createRuntime()
  const now = Date.now()
  receive()([await approve(root, app.identity, 'member', now), await approve(root, other, 'member', now), await upsert(other)], false)
  const writer = createProjectWriter({
    allowed: () => true, selfId: () => app.getSelf().id, getCatalog: app.getCatalog, saveProject: app.saveProject, changed: vi.fn(),
  })
  const request = (name: string, args: JsonObject): ConfirmRequest => ({
    name, arguments: args, requestId: 1, risk: name === 'project.update' ? 'destructive' : 'write', signal: new AbortController().signal, definition: { inputSchema: { type: 'object' } },
  })
  async function save(req: ConfirmRequest) {
    const confirmation = writer.confirm(req, 'gateway-fingerprint')
    writer.decide(writer.getApproval()!, true)
    expect(await confirmation).toBe(true)
    return writer.publish(req)
  }
  try {
    const groupId = await app.saveGroup({ name: 'Team', members: [] })
    const id = await save(request('project.create', {
      title: 'Posted', summary: 'Summary', description: 'Details', tags: ['game'], lang: 'ja', groupId,
      url: 'https://example.com', media: [{ url: 'https://example.com/art.png' }],
      recruitment: { roles: ['tester'], description: 'Join' },
    }))
    const first = app.getCatalog().projects.get(id)!
    expect(readRecord(JSON.parse(JSON.stringify(first)))).toEqual(first)
    expect(sent()).toHaveBeenLastCalledWith(null, first)
    expect(await save(request('project.update', { projectId: id, title: 'Edited', recruitment: null }))).toBe(id)
    const second = app.getCatalog().projects.get(id)!
    expect(second).toMatchObject({ title: 'Edited', summary: first.summary, description: first.description, url: first.url,
      tags: first.tags, lang: 'ja', media: first.media, groupId, rev: 2, createdAt: first.createdAt })
    expect(second).not.toHaveProperty('recruitment')
    expect(readRecord(JSON.parse(JSON.stringify(second)))).toEqual(second)
    expect(sent()).toHaveBeenLastCalledWith(null, second)
    expect(await writer.confirm(request('project.update', { projectId: PROJECT_ID, title: 'Stolen' }), 'gateway-fingerprint')).toBe(false)
  } finally { writer.cancelAll() }
})

it('publishes, broadcasts and ends recruitment through the existing project save path', async () => {
  const [root] = await identities()
  ROOT_ADMIN_DIDS.push(root.did)
  const app = runtime = await createRuntime()
  receive()([await approve(root, app.identity, 'member', Date.now())], false)
  const fields = { title: 'Game', summary: 'Fun', description: '', tags: [] }
  const recruitment = { roles: ['tester' as const], description: 'Help us test', contact: 'team@example.com' }
  const id = await app.saveProject({ ...fields, recruitment })
  const record = app.getCatalog().projects.get(id)!
  expect(record.recruitment).toEqual(recruitment)
  expect(readRecord(JSON.parse(JSON.stringify(record)))).toEqual(record)
  expect(sent()).toHaveBeenCalledWith(null, record)
  await app.saveProject(fields, id)
  expect(app.getCatalog().projects.get(id)).toMatchObject({ rev: 2 })
  expect(app.getCatalog().projects.get(id)).not.toHaveProperty('recruitment')
  expect(sent()).toHaveBeenCalledWith(null, app.getCatalog().projects.get(id))
})

it('falls back to the latest retained request name for an approved person until a profile arrives', async () => {
  const [root, author] = await identities()
  ROOT_ADMIN_DIDS.push(root.did)
  runtime = await createRuntime()
  const request = await makeWire(author, { type: 'gdmw:approval-request', displayName: ' Team Sakura ', message: '', requestedAt: 10 })
  const grant = await makeWire(root, {
    type: 'gdmw:approval', subject: author.did, role: 'member', issuedAt: 11, requestSignature: request.signature,
  })
  receive()([request], false)
  expect(runtime.displayNameFor(author.did)).toBeUndefined()
  receive()([grant], false)
  expect(runtime.displayNameFor(author.did)).toBe('Team Sakura')
  const profile = await makeWire(author, { type: 'gdmw:profile', displayName: 'Sakura Studio', updatedAt: 12 })
  receive()([profile], false)
  expect(runtime.displayNameFor(author.did)).toBe('Sakura Studio')
  receive()([await revoke(root, author, 13)], false)
  expect(runtime.displayNameFor(author.did)).toBeUndefined()
})

it('uses the submitted approval name to publish once after a role is granted', async () => {
  const [root] = await identities()
  ROOT_ADMIN_DIDS.push(root.did)
  const app = runtime = await createRuntime()
  await expect(app.requestApproval(' Local name ', '')).resolves.toBe(true)
  expect(app.preferences.get().displayName?.value).toBe('Local name')
  expect(sentRecords()).toHaveLength(1)
  expect(sentRecords().at(-1)).toEqual(expect.objectContaining({ type: 'gdmw:approval-request', displayName: 'Local name' }))

  receive()([await approve(root, app.identity, 'member', Date.now())], false)
  await vi.waitFor(() => expect(app.getCatalog().profiles.get(app.identity.did)?.displayName).toBe('Local name'))
  expect(sentRecords()).toHaveLength(2)
  await app.saveDisplayName(' Local name ')
  expect(sentRecords()).toHaveLength(2)

  await app.saveDisplayName('Local edit')
  expect(app.displayNameFor(app.identity.did)).toBe('Local edit')
  expect(sentRecords().at(-1)).toEqual(expect.objectContaining({ type: 'gdmw:profile', displayName: 'Local edit' }))

  await expect(app.requestApproval('Already approved', '')).resolves.toBe(false)
  expect(sentRecords()).toHaveLength(4)
  expect(sentRecords().at(-1)).toEqual(expect.objectContaining({ type: 'gdmw:profile', displayName: 'Already approved' }))
})

it('starts peer sync and accepts works while the local catalog read is pending', async () => {
  const [root, author] = await identities()
  ROOT_ADMIN_DIDS.push(root.did)
  const approval = await approve(root, author, 'member', 1)
  const project = await upsert(author)
  let finishRead!: (value: string | null) => void
  const localRead = new Promise<string | null>(resolve => { finishRead = resolve })
  vi.mocked(catalogReplica.read).mockReturnValueOnce(localRead)
  const startup = createRuntime().then(app => { runtime = app; return app })
  try {
    await vi.waitFor(() => {
      expect(catalogReplica.read).toHaveBeenCalled()
      expect(network().mock.results.at(-1)?.value.start).toHaveBeenCalledOnce()
      expect(runtime).toBeDefined()
    })
    const app = await startup
    receive()([approval, project], false)
    expect(app.getCatalog().projects.get(PROJECT_ID)).toEqual(project)
  } finally {
    finishRead(null)
    await startup
  }
})

it('merges the restored catalog after startup', async () => {
  const [root, author] = await identities()
  ROOT_ADMIN_DIDS.push(root.did)
  const project = await upsert(author)
  vi.mocked(catalogReplica.read).mockResolvedValue(JSON.stringify({
    v: 1, records: [await approve(root, author, 'member', 1), project],
  }))
  const app = runtime = await createRuntime()

  await vi.waitFor(() => expect(app.getCatalog().projects.get(PROJECT_ID)).toEqual(project))
  expect(network().mock.calls.at(-1)![0].snapshot()).toContainEqual(project)
})

it('waits for mirror restore before bootstrapping a profile on startup', async () => {
  const identity = await ensureDidIdentity()
  ROOT_ADMIN_DIDS.push(identity.did)
  createLocalPreferences().setName('Old local name')
  const profile = await makeWire(identity, { type: 'gdmw:profile', displayName: 'Current name', updatedAt: 12 })
  vi.mocked(catalogReplica.read).mockResolvedValue(JSON.stringify({ v: 1, records: [profile] }))
  const app = runtime = await createRuntime()
  await vi.waitFor(() => expect(app.displayNameFor(identity.did)).toBe('Current name'))
  await app.saveDisplayName('Current name')
  expect(sentRecords()).toEqual([])
  const migrated = await acceptProfileRecord(sentProfiles().mock.calls.at(-1)![1])
  expect(migrated).toMatchObject({ ok: true, person: identity.did, envelope: { rev: 1 }, body: { displayName: 'Current name' } })
})

it('preserves legacy data and does not overwrite an unresolved shared pointer during automatic migration', async () => {
  const self = await ensureDidIdentity()
  ROOT_ADMIN_DIDS.push(self.did)
  const imageCid = 'A'.repeat(32)
  const legacy = await makeWire(self, { type: 'gdmw:profile', displayName: 'Saved', bio: 'About', avatarCid: imageCid, updatedAt: 10 })
  vi.mocked(catalogReplica.read).mockResolvedValue(JSON.stringify({ v: 1, records: [legacy] }))
  publishSharedProfile('unavailable', { app: 'other-app' })
  const app = runtime = await createRuntime()
  await vi.waitFor(() => expect(getProfile(self.did, app)).toMatchObject({ displayName: 'Saved', bio: 'About', imageCid }))
  await vi.waitFor(() => expect(getBlob).toHaveBeenCalledWith('unavailable'))
  expect(readSharedProfile()?.cid).toBe('unavailable')
  expect(sentProfiles()).not.toHaveBeenCalled()
})

it('retries an in-flight startup profile failure after a peer connects', async () => {
  const self = await ensureDidIdentity()
  ROOT_ADMIN_DIDS.push(self.did)
  const envelope = await buildProfileEnvelope(self, { body: { displayName: 'Recovered profile' }, now: 100 })
  blobs.set('profile', new TextEncoder().encode(JSON.stringify(envelope)))
  publishSharedProfile('profile', { app: 'other-app' })
  let failStartup!: (error: Error) => void
  vi.mocked(getBlob).mockImplementationOnce(() => new Promise((_resolve, reject) => { failStartup = reject }))
  const app = runtime = await createRuntime()
  await vi.waitFor(() => expect(getBlob).toHaveBeenCalledExactlyOnceWith('profile'))

  const { changed } = network().mock.calls.at(-1)![0]
  vi.useFakeTimers()
  try {
    changed({ status: 'joined', peers: 1 })
    failStartup(new Error('No reachable peers'))
    await vi.advanceTimersByTimeAsync(4_999)
    expect(getBlob).toHaveBeenCalledExactlyOnceWith('profile')
    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => expect(app.displayNameFor(self.did)).toBe('Recovered profile'))
    expect(vi.mocked(getBlob).mock.calls).toEqual([['profile'], ['profile']])
  } finally { vi.useRealTimers() }
})

it('publishes stats for a public viewer and exposes totals after they become an admin', async () => {
  const [root, author] = await identities()
  ROOT_ADMIN_DIDS.push(root.did)
  const app = runtime = await createRuntime()
  receive()([await approve(root, author, 'member', 10), await upsert(author)], false)
  expect(app.getProjectStats(PROJECT_ID)).toBeUndefined()
  app.trackProject(PROJECT_ID, 'detail')
  window.dispatchEvent(new Event('pagehide'))
  await vi.waitFor(() => expect(sent()).toHaveBeenCalledExactlyOnceWith(null, expect.objectContaining({
    type: 'gdmw:stats', views: { [PROJECT_ID]: 2 },
  })))
  const now = Date.now()
  const selfView = await makeWire(author, { type: 'gdmw:stats', day: utcDay(now), updatedAt: now, views: { [PROJECT_ID]: 7 } })
  receive()([selfView, await approve(root, app.identity, 'admin', now)], false)
  expect(app.getProjectStats(PROJECT_ID)?.month).toEqual({ impression: 0, detail: 1, click: 0 })
})

it('creates a group, lets an invitee join and post under it, and enforces ownership', async () => {
  const [root, friend, stranger] = await identities()
  ROOT_ADMIN_DIDS.push(root.did)
  const app = runtime = await createRuntime()
  await expect(app.saveGroup({ name: 'Circle', members: [] })).rejects.toThrow()
  const now = Date.now()
  receive()([
    await approve(root, app.identity, 'member', now), await approve(root, friend, 'member', now),
    await approve(root, stranger, 'member', now),
  ], false)
  const avatarCid = 'A'.repeat(32)
  const groupId = await app.saveGroup({ name: ' Circle ', bio: ' Hello ', avatarCid, members: [friend.did, app.identity.did] })
  const group = app.getCatalog().groups.get(groupId)!
  expect(group.record).toMatchObject({ name: 'Circle', bio: 'Hello', avatarCid, members: [friend.did], rev: 1 })
  expect(group).toMatchObject({ owner: app.identity.did, members: [app.identity.did], invited: [friend.did] })
  await expect(app.setGroupMembership(groupId, false)).rejects.toThrow()

  // The invitee accepts through a record signed by their own leaf.
  receive()([await makeWire(friend, { type: 'gdmw:group-membership', groupId, joined: true, updatedAt: Date.now() })], false)
  expect(app.getCatalog().groups.get(groupId)?.members).toEqual([app.identity.did, friend.did])

  const fields = { title: 'Game', summary: 'Fun', description: '', url: 'https://example.com/', tags: [] }
  const projectId = await app.saveProject({ ...fields, groupId })
  expect(app.groupFor(app.getCatalog().projects.get(projectId)!)?.record.groupId).toBe(groupId)
  await expect(app.saveProject({ ...fields, groupId: PROJECT_ID })).rejects.toThrow()

  const strangerGroup = await makeWire(stranger, {
    type: 'gdmw:group-upsert', groupId: PROJECT_ID, name: 'Other', members: [app.identity.did],
    createdAt: Date.now(), updatedAt: Date.now(), rev: 1,
  })
  receive()([strangerGroup], false)
  await expect(app.saveGroup({ name: 'Hijack', avatarCid, members: [] }, PROJECT_ID)).rejects.toThrow()
  await app.setGroupMembership(PROJECT_ID, false)
  expect(app.getCatalog().groups.get(PROJECT_ID)).toMatchObject({ invited: [], declined: [app.identity.did] })
  await app.setGroupMembership(PROJECT_ID, true)
  expect(app.getCatalog().groups.get(PROJECT_ID)?.members).toEqual([stranger.did, app.identity.did])

  await app.saveGroup({ name: 'Circle', bio: 'Hello', avatarCid: 'B'.repeat(32), members: [friend.did] }, groupId)
  expect(app.getCatalog().groups.get(groupId)?.record.avatarCid).toBe('B'.repeat(32))
  await app.saveGroup({ name: 'Circle', bio: 'Hello', members: [friend.did] }, groupId)
  expect(app.getCatalog().groups.get(groupId)?.record.avatarCid).toBeUndefined()
  await app.deleteGroup(groupId)
  expect(app.getCatalog().groups.has(groupId)).toBe(false)
  expect(app.groupFor(app.getCatalog().projects.get(projectId)!)).toBeUndefined()
})

it('keeps the signed bio and avatar when only the display name changes, and allows clearing them', async () => {
  const [root] = await identities()
  ROOT_ADMIN_DIDS.push(root.did)
  const app = runtime = await createRuntime()
  receive()([await approve(root, app.identity, 'member', Date.now())], false)
  const avatarCid = 'A'.repeat(32)
  await app.saveProfile({ displayName: ' Sakura ', bio: ' About us ', imageCid: avatarCid })
  expect(app.bioFor(app.identity.did)).toBe('About us')
  expect(app.avatarFor(app.identity.did)).toBe(avatarCid)
  await app.saveDisplayName('Sakura Studio')
  expect(app.getCatalog().profiles.get(app.identity.did)).toMatchObject({ displayName: 'Sakura Studio', bio: 'About us', avatarCid })
  await app.saveProfile({ displayName: 'Sakura Studio', bio: '', imageCid: null })
  expect(app.bioFor(app.identity.did)).toBeUndefined()
  expect(app.avatarFor(app.identity.did)).toBeUndefined()
})

it('publishes profile links in order, preserves them in other edits, and omits them when cleared', async () => {
  const [root] = await identities()
  ROOT_ADMIN_DIDS.push(root.did)
  const app = runtime = await createRuntime()
  receive()([await approve(root, app.identity, 'member', Date.now())], false)
  const links = [{ url: 'https://github.com/circle', label: 'Code' }, { url: 'http://example.com' }]
  await app.saveProfile({ displayName: 'Circle', bio: '', links })
  expect(app.linksFor(app.identity.did)).toEqual(links)
  await app.saveDisplayName('Circle Studio')
  await app.saveProfile({ displayName: 'Circle Studio', bio: 'Games' })
  expect(app.linksFor(app.identity.did)).toEqual(links)
  await expect(app.saveProfile({ displayName: 'Circle Studio', bio: 'Games', links: [{ url: 'javascript:alert(1)' }] })).rejects.toThrow()
  expect(app.linksFor(app.identity.did)).toEqual(links)
  await app.saveProfile({ displayName: 'Circle Studio', bio: 'Games', links: [...links].reverse() })
  expect(app.linksFor(app.identity.did)).toEqual([...links].reverse())
  await app.saveProfile({ displayName: 'Circle Studio', bio: 'Games', links: [] })
  expect(app.getCatalog().profiles.get(app.identity.did)).not.toHaveProperty('links')
})

it('dual-publishes the signed tc:profile and the unchanged legacy wire, and announces its stored CID', async () => {
  const self = await ensureDidIdentity()
  ROOT_ADMIN_DIDS.push(self.did)
  const app = runtime = await createRuntime()
  const imageCid = 'A'.repeat(32)
  const fields = { displayName: 'Sakura', bio: 'About', imageCid, color: '#123456', emoji: '🌸', links: [{ url: 'https://example.com' }] }
  await app.saveProfile(fields)
  const raw = sentProfiles().mock.calls.at(-1)![1]
  const accepted = await acceptProfileRecord(raw)
  expect(accepted).toMatchObject({ ok: true, person: self.did, envelope: { rev: 1 }, body: fields })
  expect(getProfile(self.did, app)).toMatchObject(fields)
  const legacy = sent().mock.calls.find((call: Parameters<ReturnType<typeof createNetwork>['send']>) => call[1].type === 'gdmw:profile')![1]
  expect(readRecord(legacy)).toMatchObject({ type: 'gdmw:profile', displayName: 'Sakura', avatarCid: imageCid })
  expect(legacy).not.toHaveProperty('imageCid')
  expect(legacy).not.toHaveProperty('color')
  expect(legacy).not.toHaveProperty('emoji')
  const pointer = readSharedProfile()!
  expect(pointer).toMatchObject({ from: 'gdm-world', meta: {} })
  expect(new TextDecoder().decode(blobs.get(pointer.cid))).toBe(raw)
  await app.saveProfile({ bio: 'Another bio' })
  const next = await acceptProfileRecord(sentProfiles().mock.calls.at(-1)![1])
  expect(next).toMatchObject({ ok: true, envelope: { rev: 2 }, body: { ...fields, bio: 'Another bio' } })
  expect(next.ok && accepted.ok && next.body.updatedAt > accepted.body.updatedAt).toBe(true)
  await app.saveProfile({ imageCid: null, color: null, emoji: null, links: [], bio: '' })
  const cleared = await acceptProfileRecord(sentProfiles().mock.calls.at(-1)![1])
  expect(cleared).toMatchObject({ ok: true, envelope: { rev: 3 }, body: { displayName: 'Sakura' } })
  if (!cleared.ok) throw new Error('Invalid profile')
  expect(Object.keys(cleared.body).sort()).toEqual(['displayName', 'updatedAt'])
  expect(app.getCatalog().profiles.get(self.did)).not.toHaveProperty('avatarCid')
})

it('prefers verified peer v2 snapshots over legacy records, ignores invalid and stale records, and gates visibility by approval', async () => {
  const [root, other, outsider] = await identities()
  ROOT_ADMIN_DIDS.push(root.did)
  const app = runtime = await createRuntime()
  const first = await buildProfileEnvelope(other, { body: { displayName: 'Shared', color: '#112233' }, now: 100 })
  const latest = await buildProfileEnvelope(other, { body: { displayName: 'Shared latest' }, now: 200,
    previous: { rev: first.rev, body: { displayName: 'Shared', color: '#112233', updatedAt: 100 } } })
  const receiveProfile = (wire: unknown) => network().mock.calls.at(-1)![0].receiveProfile!(new TextEncoder().encode(JSON.stringify(wire)))
  receiveProfile({ ...latest, body: { displayName: 'Forged', updatedAt: 200 } })
  receiveProfile(latest)
  receiveProfile(first)
  receiveProfile(await buildProfileEnvelope(outsider, { body: { displayName: 'Outsider' }, now: 200 }))
  receive()([await approve(root, other, 'member', 10), await makeWire(other, {
    type: 'gdmw:profile', displayName: 'Legacy newer timestamp', avatarCid: 'A'.repeat(32), updatedAt: 300,
  })], false)
  await vi.waitFor(() => expect(getProfile(other.did, app)).toMatchObject({ displayName: 'Shared latest', updatedAt: 200 }))
  expect(app.avatarFor(other.did)).toBeUndefined()
  expect(getProfile(other.did, app)?.color).toBeUndefined()
  expect(getProfile(outsider.did, app)).toBeUndefined()
  const snapshot = network().mock.calls.at(-1)![0].profileSnapshot!()
  expect(snapshot).toContain(JSON.stringify(latest))
  expect(snapshot).not.toContain(JSON.stringify(first))
  expect(snapshot).toHaveLength(1)
  receive()([await revoke(root, other, 400)], false)
  expect(getProfile(other.did, app)).toBeUndefined()
  expect(network().mock.calls.at(-1)![0].profileSnapshot!()).toEqual([])
})

it('reads the same-origin signed profile before bootstrap, subscribes to changes and rejects foreign or stale pointers', async () => {
  const self = await ensureDidIdentity()
  ROOT_ADMIN_DIDS.push(self.did)
  createLocalPreferences().setName('Old local preference')
  const first = await buildProfileEnvelope(self, { body: { displayName: 'Other app', bio: '  Keep spacing  ', color: '#112233' }, now: 100 })
  const storePointer = (cid: string, envelope: unknown) => {
    blobs.set(cid, new TextEncoder().encode(JSON.stringify(envelope)))
    publishSharedProfile(cid, { app: 'other-app' })
  }
  storePointer('first', first)
  const app = runtime = await createRuntime()
  await vi.waitFor(() => expect(app.displayNameFor(self.did)).toBe('Other app'))
  await vi.waitFor(() => expect(app.getCatalog().profiles.get(self.did)?.displayName).toBe('Other app'))
  expect(readSharedProfile()?.cid).toBe('first')
  const [other] = await identities()
  const second = await buildProfileEnvelope(self, { body: { displayName: 'Other app edit', bio: '  Keep spacing  ', emoji: '🌸' }, now: 200,
    previous: { rev: first.rev, body: { displayName: 'Other app', bio: '  Keep spacing  ', color: '#112233', updatedAt: 100 } } })
  storePointer('second', second)
  await vi.waitFor(() => expect(getProfile(self.did, app)).toMatchObject({ displayName: 'Other app edit', emoji: '🌸' }))
  expect(getProfile(self.did, app)?.color).toBeUndefined()
  storePointer('old', first)
  storePointer('foreign', await buildProfileEnvelope(other, { body: { displayName: 'Foreign' }, now: 300 }))
  await vi.waitFor(() => expect(getBlob).toHaveBeenCalledWith('foreign'))
  expect(app.displayNameFor(self.did)).toBe('Other app edit')
  await app.saveProfile({ emoji: '🌷' })
  const changed = await acceptProfileRecord(sentProfiles().mock.calls.at(-1)![1])
  expect(changed).toMatchObject({ ok: true, envelope: { rev: 3 }, body: { displayName: 'Other app edit', bio: '  Keep spacing  ', emoji: '🌷' } })
})

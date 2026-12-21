import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFINITION_DIGEST_META, definitionDigest, McpServer } from '@tik-choco/mistlib-mcp/mcp'
import type { ConfirmRequest, JsonObject } from '@tik-choco/mistlib-mcp'
import { MCP_VERSION } from '@tik-choco/mistlib-mcp/wire'
import { createDidIdentity } from '../../crypto/didIdentity'
import { PROJECT_ID, upsert } from '../../test/fixtures'
import { deriveCatalog } from '../catalogStore'
import { LIMITS, makeWire, readRecord } from '../wires'
import { MCP_NAMESPACE, registerCatalogTools, registerWriteTools } from './tools'
import { APPROVAL_TIMEOUT_MS, createProjectWriter } from './write'
import type { ProjectWriteAccess } from './write'

const fingerprint = 'a'.repeat(64)
const encode = (value: object) => new TextEncoder().encode(JSON.stringify(value))
let writer: ReturnType<typeof createProjectWriter>
let access: ProjectWriteAccess
let server: McpServer
let responses: JsonObject[]
let requestId: number
let removeWriteTools: () => void
const fields = { title: 'Game', summary: 'A game' }
function request(name: string, args: JsonObject): ConfirmRequest {
  return { name, arguments: args, requestId: ++requestId, risk: name === 'project.update' ? 'destructive' : 'write', signal: new AbortController().signal, definition: { inputSchema: { type: 'object' } } }
}
async function rpc(method: string, params: object = {}) {
  const id = ++requestId
  await server.receive(encode({ jsonrpc: '2.0', id, method, params }))
  await vi.waitFor(() => expect(responses.some(response => response.id === id)).toBe(true))
  return responses.find(response => response.id === id)!
}
const call = (name: string, args: object) => {
  const tool = server.catalog().find(tool => tool.name === name)
  return rpc('tools/call', { name, arguments: args,
    _meta: { [DEFINITION_DIGEST_META]: tool && definitionDigest(name, tool) } })
}

beforeEach(async () => {
  const self = await createDidIdentity()
  const catalog = deriveCatalog([await upsert(self, {
    kind: 'game',
    recruitment: { roles: ['tester'], description: 'Help' }, gameUrl: 'https://example.com/game',
    highlights: ['魔法を作る'], bgmUrl: 'https://example.com/song.ogg',
    thumbnailCid: 'b'.repeat(32), media: [{ cid: 'a'.repeat(32) }], lang: 'ja', vrchatWorld: true,
  })], [self.did], 100)
  access = {
    getCatalog: () => catalog, selfId: () => self.did, allowed: () => true, changed: vi.fn(),
    saveProject: vi.fn(async (value, id, guard) => {
      guard()
      const projectId = id ?? crypto.randomUUID()
      catalog.projects.set(projectId, await makeWire(self, { ...value, type: 'gdmw:project-upsert',
        projectId, createdAt: 20, updatedAt: 30, rev: 2 }))
      return projectId
    }),
  }
  writer = createProjectWriter(access)
  responses = []
  requestId = 0
  server = new McpServer({ namespace: MCP_NAMESPACE, confirm: req => writer.confirm(req, fingerprint), transport: {
    send: bytes => { responses.push(JSON.parse(new TextDecoder().decode(bytes))) }, onMessage: () => () => {},
  } })
  registerCatalogTools(server, access.getCatalog)
  removeWriteTools = registerWriteTools(server, access.getCatalog, writer)
  await rpc('initialize', { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  await server.receive(encode({ jsonrpc: '2.0', method: 'notifications/initialized' }))
})
afterEach(() => {
  writer.cancelAll()
  server.dispose()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('rejects invalid create/update JSON Schema arguments before asking for approval', async () => {
  for (const [name, args] of [
    ['project.create', { title: 'Missing summary' }],
    ['project.create', { ...fields, title: 'x'.repeat(LIMITS.title + 1) }],
    ['project.create', { ...fields, tags: Array(9).fill('tag') }],
    ['project.create', { ...fields, highlights: Array(9).fill('caption') }],
    ['project.create', { ...fields, highlights: [7] }],
    ['project.create', { ...fields, lang: 'fr' }],
    ['project.create', { ...fields, kind: 'unknown' }],
    ['project.create', { ...fields, kind: null }],
    ['project.update', { projectId: PROJECT_ID, kind: 'unknown' }],
    ['project.create', { ...fields, translations: { en: { title: 'Only title' } } }],
    ['project.create', { ...fields, media: [{ cid: 'a'.repeat(32) }] }],
    ['project.create', { ...fields, recruitment: { roles: [], description: '', extra: true } }],
    ['project.update', { title: 'Missing UUID' }],
    ['project.update', { projectId: PROJECT_ID }],
    ['project.update', { projectId: PROJECT_ID, title: null }],
    ['project.update', { projectId: PROJECT_ID, thumbnailCid: 'x'.repeat(32) }],
    ['project.create', { ...fields, vrchatWorld: 'true' }],
    ['project.create', { ...fields, vrchatWorld: null }],
    ['project.update', { projectId: PROJECT_ID, vrchatWorld: 1 }],
    ['project.create', { ...fields, reviewQuestion: null }],
    ['project.create', { ...fields, reviewQuestion: '' }],
    ['project.create', { ...fields, reviewQuestion: 'x'.repeat(LIMITS.reviewQuestion + 1) }],
    ['project.update', { projectId: PROJECT_ID, reviewQuestion: 1 }],
  ] as const) {
    expect(await call(name, args)).toHaveProperty('error')
    expect(writer.getApproval()).toBeUndefined()
  }
  expect(access.saveProject).not.toHaveBeenCalled()
})

it('rejects input that passes schema but fails the wire validator or group/ownership checks', async () => {
  for (const args of [
    { ...fields, title: '   ' }, { ...fields, url: 'javascript:alert(1)' }, { ...fields, gameUrl: 'ftp://example.com/game' },
    { ...fields, bgmUrl: 'data:audio/mpeg;base64,a' }, { ...fields, highlights: ['a'.repeat(41)] },
    { ...fields, highlights: [' untrimmed'] },
    { ...fields, reviewQuestion: ' Untrimmed?' },
    { ...fields, reviewQuestion: 'What worked?\nWhy?' },
    { ...fields, media: [{ url: 'http://example.com/image.png' }] },
    { ...fields, lang: 'ja', translations: { ja: { ...fields, description: '' } } },
    { ...fields, recruitment: { roles: ['Tester', 'tester'], description: '' } },
    { ...fields, groupId: crypto.randomUUID() },
  ]) {
    expect(await call('project.create', args)).toHaveProperty('error')
    expect(writer.getApproval()).toBeUndefined()
  }
  const someoneElse = await createDidIdentity()
  access.getCatalog().roles.set(someoneElse.did, 'admin')
  access.selfId = () => someoneElse.did
  expect(await call('project.update', { projectId: PROJECT_ID, title: 'Stolen' })).toHaveProperty('error')
  expect(access.saveProject).not.toHaveBeenCalled()
})

it('creates only after approval and returns the published detail', async () => {
  const urls = { url: 'https://example.com/about', gameUrl: 'https://example.com/game', bgmUrl: 'https://example.com/music.mp3', highlights: ['👩🏽‍🚀'.repeat(40)] }
  const result = call('project.create', { ...fields, ...urls, kind: 'game', media: [{ url: 'https://example.com/image.png' }] })
  await vi.waitFor(() => expect(writer.getApproval()?.fields).toMatchObject({ ...fields, kind: 'game', tags: [], description: '' }))
  expect(access.saveProject).not.toHaveBeenCalled()
  expect(writer.getApproval()?.fingerprint).toBe(fingerprint)
  writer.decide(writer.getApproval()!, true)
  expect(await result).toMatchObject({ result: { structuredContent: {
    projectId: expect.any(String), id: expect.any(String), ...fields, ...urls, kind: 'game', recruitment: null,
    media: [{ url: 'https://example.com/image.png' }],
  } } })
  expect(writer.getApproval()).toBeUndefined()
})

it('applies only supplied fields and clears recruitment and kind with null', async () => {
  const before = access.getCatalog().projects.get(PROJECT_ID)!
  const result = call('project.update', { projectId: PROJECT_ID, title: 'Edited', kind: null, recruitment: null, gameUrl: null, bgmUrl: null, highlights: null })
  await vi.waitFor(() => expect(writer.getApproval()?.before?.title).toBe(before.title))
  expect(writer.getApproval()?.fields).toMatchObject({
    title: 'Edited', summary: before.summary, description: before.description, tags: before.tags, url: before.url,
    media: before.media, lang: 'ja',
  })
  expect(writer.getApproval()?.fields).not.toHaveProperty('recruitment')
  expect(writer.getApproval()?.fields).not.toHaveProperty('kind')
  expect(writer.getApproval()?.fields).not.toHaveProperty('gameUrl')
  expect(writer.getApproval()?.fields).not.toHaveProperty('bgmUrl')
  expect(writer.getApproval()?.fields).not.toHaveProperty('highlights')
  writer.decide(writer.getApproval()!, true)
  const response = await result
  expect(response).toMatchObject({ result: { structuredContent: { projectId: PROJECT_ID, title: 'Edited', recruitment: null } } })
  expect(response).not.toHaveProperty('result.structuredContent.kind')
  expect(access.getCatalog().projects.get(PROJECT_ID)?.vrchatWorld).toBe(true)
})

async function approveCall(name: string, args: JsonObject) {
  const result = call(name, args)
  await vi.waitFor(() => expect(writer.getApproval()).toBeDefined())
  const approval = writer.getApproval()!
  writer.decide(approval, true)
  return { approval, response: await result }
}
const saved = () => vi.mocked(access.saveProject).mock.calls.at(-1)![0]

it('sets the reviewer question on create and returns it in the published detail', async () => {
  const reviewQuestion = 'What worked?'
  const { approval, response } = await approveCall('project.create', { ...fields, reviewQuestion })
  expect(approval.fields.reviewQuestion).toBe(reviewQuestion)
  expect(saved().reviewQuestion).toBe(reviewQuestion)
  expect(response).toHaveProperty('result.structuredContent.reviewQuestion', reviewQuestion)
})

it('changes the reviewer question on update, preserves it when omitted, and clears it with null', async () => {
  const reviewQuestion = 'Which level was hardest?'
  const updated = await approveCall('project.update', { projectId: PROJECT_ID, reviewQuestion })
  expect(updated.approval.fields.reviewQuestion).toBe(reviewQuestion)
  expect(updated.response).toHaveProperty('result.structuredContent.reviewQuestion', reviewQuestion)

  await approveCall('project.update', { projectId: PROJECT_ID, title: 'Edited' })
  expect(saved().reviewQuestion).toBe(reviewQuestion)

  const cleared = await approveCall('project.update', { projectId: PROJECT_ID, reviewQuestion: null })
  expect(cleared.approval.before?.reviewQuestion).toBe(reviewQuestion)
  expect(cleared.approval.fields).not.toHaveProperty('reviewQuestion')
  expect(saved()).not.toHaveProperty('reviewQuestion')
  expect(access.getCatalog().projects.get(PROJECT_ID)).not.toHaveProperty('reviewQuestion')
  expect(cleared.response).not.toHaveProperty('result.structuredContent.reviewQuestion')
})

it('sets vrchatWorld on create, and leaves the data shape unchanged when it is not set or false', async () => {
  const set = await approveCall('project.create', { ...fields, vrchatWorld: true })
  expect(set.approval.fields.vrchatWorld).toBe(true)
  expect(saved()).toHaveProperty('vrchatWorld', true)
  expect(set.response).toMatchObject({ result: { structuredContent: { vrchatWorld: true } } })
  const plainInputs: JsonObject[] = [fields, { ...fields, vrchatWorld: false }]
  for (const args of plainInputs) {
    const plain = await approveCall('project.create', args)
    expect(plain.approval.fields).not.toHaveProperty('vrchatWorld')
    expect(saved()).toStrictEqual({ ...fields, description: '', tags: [] })
    expect(plain.response).not.toHaveProperty('result.structuredContent.vrchatWorld')
  }
})

it('sets and clears vrchatWorld on update with true, false or null', async () => {
  for (const value of [null, false]) {
    const cleared = await approveCall('project.update', { projectId: PROJECT_ID, vrchatWorld: value })
    expect(cleared.approval.before?.vrchatWorld).toBe(true)
    expect(cleared.approval.fields).not.toHaveProperty('vrchatWorld')
    expect(saved()).not.toHaveProperty('vrchatWorld')
    expect(cleared.response).not.toHaveProperty('result.structuredContent.vrchatWorld')
    expect(access.getCatalog().projects.get(PROJECT_ID)).not.toHaveProperty('vrchatWorld')
    const set = await approveCall('project.update', { projectId: PROJECT_ID, vrchatWorld: true })
    expect(set.approval.before).not.toHaveProperty('vrchatWorld')
    expect(set.approval.fields.vrchatWorld).toBe(true)
    expect(set.response).toMatchObject({ result: { structuredContent: { vrchatWorld: true } } })
    expect(access.getCatalog().projects.get(PROJECT_ID)?.vrchatWorld).toBe(true)
  }
})

it('keeps the VRChat preference and existing uploaded media when the summary is edited', async () => {
  const preserved = { vrchatWorld: true, thumbnailCid: 'b'.repeat(32), media: [{ cid: 'a'.repeat(32) }] }
  const { approval, response } = await approveCall('project.update', { projectId: PROJECT_ID, summary: 'Changed' })
  expect(approval.fields).toMatchObject(preserved)
  expect(saved()).toMatchObject(preserved)
  expect(response).toMatchObject({ result: { structuredContent: { summary: 'Changed', ...preserved } } })
  expect(readRecord(access.getCatalog().projects.get(PROJECT_ID))).toMatchObject({ summary: 'Changed', ...preserved })
})

it('changes kind independently and preserves it on unrelated updates', async () => {
  const change = call('project.update', { projectId: PROJECT_ID, kind: 'tool' })
  await vi.waitFor(() => expect(writer.getApproval()?.fields.kind).toBe('tool'))
  writer.decide(writer.getApproval()!, true)
  expect(await change).toHaveProperty('result.structuredContent.kind', 'tool')
  const edit = call('project.update', { projectId: PROJECT_ID, title: 'New title' })
  await vi.waitFor(() => expect(writer.getApproval()?.fields.kind).toBe('tool'))
  writer.decide(writer.getApproval()!, true)
  expect(await edit).toHaveProperty('result.structuredContent.kind', 'tool')
})

it('returns a confirmation denial from the SDK on rejection', async () => {
  const result = call('project.create', fields)
  await vi.waitFor(() => expect(writer.getApproval()).toBeDefined())
  writer.decide(writer.getApproval()!, false)
  expect(await result).toMatchObject({ error: { message: 'Confirmation denied' } })
  expect(access.saveProject).not.toHaveBeenCalled()
})

it('returns the same SDK denial when the approval timeout elapses', async () => {
  vi.useFakeTimers()
  const result = call('project.create', fields)
  expect(writer.getApproval()).toBeDefined()
  await vi.advanceTimersByTimeAsync(APPROVAL_TIMEOUT_MS)
  expect(await result).toMatchObject({ error: { message: 'Confirmation denied' } })
  expect(writer.getApproval()).toBeUndefined()
  expect(access.saveProject).not.toHaveBeenCalled()
})

it('times out a request before the SDK timeout and rejects hidden tabs', async () => {
  vi.useFakeTimers()
  const pending = writer.confirm(request('project.create', fields), fingerprint)
  expect(writer.getApproval()).toBeDefined()
  await vi.advanceTimersByTimeAsync(APPROVAL_TIMEOUT_MS)
  expect(await pending).toBe(false)
  expect(writer.getApproval()).toBeUndefined()
  const second = writer.confirm(request('project.create', fields), fingerprint)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  document.dispatchEvent(new Event('visibilitychange'))
  expect(await second).toBe(false)
  expect(await writer.confirm(request('project.create', fields), fingerprint)).toBe(false)
  expect(access.saveProject).not.toHaveBeenCalled()
})

it('unregisters write tools from tools/list without affecting read-only registration', async () => {
  expect(await rpc('tools/list')).toMatchObject({ result: { tools: [
    { name: 'group.list' }, { name: 'project.create', annotations: { readOnlyHint: false, destructiveHint: false } },
    { name: 'project.get' }, { name: 'project.list' },
    { name: 'project.search' }, { name: 'project.update', annotations: { readOnlyHint: false, destructiveHint: true } },
  ] } })
  removeWriteTools()
  expect(await rpc('tools/list')).toMatchObject({ result: { tools: [
    { name: 'group.list' }, { name: 'project.get' }, { name: 'project.list' }, { name: 'project.search' },
  ] } })
  expect(await call('project.create', fields)).toHaveProperty('error')
})

it('queues requests in order, ignores stale decisions, and waits for publication before reviewing the next', async () => {
  const first = request('project.create', fields)
  const second = request('project.create', { ...fields, title: 'Second' })
  const third = request('project.create', { ...fields, title: 'Third' })
  const decisions = [first, second, third].map(req => writer.confirm(req, fingerprint))
  const approval = writer.getApproval()!
  writer.decide(approval, true)
  expect(await decisions[0]).toBe(true)
  expect(writer.getApproval()).toBeUndefined()
  await writer.publish(first)
  expect(writer.getApproval()?.fields.title).toBe('Second')
  writer.decide(approval, true)
  expect(writer.getApproval()?.fields.title).toBe('Second')
  writer.decide(writer.getApproval()!, false)
  expect(await decisions[1]).toBe(false)
  expect(writer.getApproval()?.fields.title).toBe('Third')
  writer.cancelAll()
  expect(await decisions[2]).toBe(false)
  expect(access.saveProject).toHaveBeenCalledTimes(1)
})

it('sets the audience on create, and leaves the data shape unchanged for all ages', async () => {
  const adult = await approveCall('project.create', { ...fields, contentRating: 'adult' })
  expect(adult.approval.fields.contentRating).toBe('adult')
  expect(saved()).toHaveProperty('contentRating', 'adult')
  expect(adult.response).toMatchObject({ result: { structuredContent: { contentRating: 'adult' } } })
  for (const args of [fields, { ...fields, contentRating: 'all' }]) {
    const plain = await approveCall('project.create', args)
    expect(plain.approval.fields).not.toHaveProperty('contentRating')
    expect(saved()).toStrictEqual({ ...fields, description: '', tags: [] })
    expect(plain.response).toMatchObject({ result: { structuredContent: { contentRating: 'all' } } })
  }
  for (const value of ['teen', true, 1, null]) {
    const rejected = await call('project.create', { ...fields, contentRating: value })
    expect(rejected).toMatchObject({ error: { code: -32602 } })
  }
})

it('keeps the adult audience when other fields are edited, and clears it only when asked', async () => {
  const created = await approveCall('project.create', { ...fields, contentRating: 'adult' })
  const projectId = (created.response as { result: { structuredContent: { projectId: string } } }).result.structuredContent.projectId
  const edited = await approveCall('project.update', { projectId, summary: 'Changed' })
  expect(edited.approval.fields).toMatchObject({ summary: 'Changed', contentRating: 'adult' })
  expect(saved()).toMatchObject({ contentRating: 'adult' })
  expect(access.getCatalog().projects.get(projectId)?.contentRating).toBe('adult')
  expect(edited.response).toMatchObject({ result: { structuredContent: { summary: 'Changed', contentRating: 'adult' } } })
  for (const value of [null, 'all']) {
    const cleared = await approveCall('project.update', { projectId, contentRating: value })
    expect(cleared.approval.before?.contentRating).toBe('adult')
    expect(cleared.approval.fields).not.toHaveProperty('contentRating')
    expect(saved()).not.toHaveProperty('contentRating')
    expect(access.getCatalog().projects.get(projectId)).not.toHaveProperty('contentRating')
    const set = await approveCall('project.update', { projectId, contentRating: 'adult' })
    expect(set.approval.fields.contentRating).toBe('adult')
  }
})

it('does not publish an update if the reviewed project changed or permission was revoked', async () => {
  const req = request('project.update', { projectId: PROJECT_ID, title: 'Edited' })
  const pending = writer.confirm(req, fingerprint)
  writer.decide(writer.getApproval()!, true)
  expect(await pending).toBe(true)
  access.getCatalog().projects.delete(PROJECT_ID)
  await expect(writer.publish(req)).rejects.toThrow()
  const next = request('project.create', fields)
  const nextPending = writer.confirm(next, fingerprint)
  writer.decide(writer.getApproval()!, true)
  expect(await nextPending).toBe(true)
  access.allowed = () => false
  await expect(writer.publish(next)).rejects.toThrow()
  expect(access.saveProject).not.toHaveBeenCalled()
})

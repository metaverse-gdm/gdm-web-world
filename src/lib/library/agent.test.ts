import { beforeEach, expect, it, vi } from 'vitest'
import type { JsonObject, ToolHandler } from '@tik-choco/mistlib-mcp'
import { DEFINITION_DIGEST_META, definitionDigest, McpServer, toolRisk } from '@tik-choco/mistlib-mcp/mcp'
import { MCP_VERSION, publicToolName } from '@tik-choco/mistlib-mcp/wire'
import { toolError } from '../mcp/tools'
import type { Catalog } from '../catalogStore'
import { deriveCatalog } from '../catalogStore'
import { MEMBERS_SCOPE } from '../wires'
import { createLibraryAgent, defaultPermissions } from './agent'
import type { ThreadView } from './view'
import { writeZip } from './zip'

const PUBLIC = '11111111-1111-4111-8111-111111111111'
const PRIVATE = '22222222-2222-4222-8222-222222222222'
const GROUP = '33333333-3333-4333-8333-333333333333'
const SELF = 'did:key:self'
const thread = (id: string, title: string, groupId?: string): ThreadView => ({ id, title, groupId, author: SELF, createdAt: 1, kind: 'guide', text: `${title} text`,
  agent: false, pinned: false, votes: 0, voted: false, replies: [], replyCount: 0, lastAt: 1, lastBy: SELF })

function setup() {
  const base = deriveCatalog([], [], 0)
  const catalog = { ...base, roles: new Map([[SELF, 'member' as const]]), groups: new Map([[GROUP, { record: { groupId: GROUP, name: 'Moon' }, members: [SELF] }], [PUBLIC, { record: { groupId: PUBLIC, name: 'Others' }, members: [] }]]) } as unknown as Catalog
  const skill = { author: SELF, description: '', version: '1.0.0', updatedAt: 1, size: 1, downloads: 0 }
  const library = {
    view: () => ({ threads: [thread(PUBLIC, 'Open'), thread(PRIVATE, 'Hidden', GROUP)],
      skills: [{ ...skill, id: PUBLIC, name: 'open' }, { ...skill, id: PRIVATE, name: 'hidden', groupId: GROUP }], waiting: new Map() }),
    createThread: vi.fn(async () => PUBLIC), reply: vi.fn(async () => PUBLIC),
    readSkill: vi.fn(async () => ({ fileName: 'open-1.0.0.zip', bytes: await writeZip([{ path: 'open/SKILL.md', bytes: new TextEncoder().encode('steps') }, { path: 'open/x.bin', bytes: new Uint8Array([0xff, 0xfe]) }]) })),
  }
  const agent = createLibraryAgent({ library, catalog: () => catalog, selfId: () => SELF, learned: () => [PUBLIC], changed: vi.fn() })
  const tools = new Map<string, ToolHandler>()
  agent.registerTools({ registerTool: (name, _definition, handler) => { tools.set(name, handler); return () => {} } }, message => ({ error: message }))
  const call = async (name: string, args: JsonObject = {}) => await tools.get(name)!(args, { signal: new AbortController().signal } as never) as JsonObject
  return { agent, library, call }
}
beforeEach(() => localStorage.clear())
const draft = { title: 'Memo', text: 'Body', kind: 'guide', visibility: 'public' }

it('keeps group posts and unattended posting off by default', async () => {
  const { agent, call } = setup()
  expect(agent.permissions()).toEqual(defaultPermissions)
  expect(agent.permissions()).toMatchObject({ group: false, post: false })
  expect(await call('library.thread.list')).toMatchObject({ total: 1, items: [{ title: 'Open', learned: true }] })
  expect(await call('library.thread.get', { id: PRIVATE })).toEqual({ error: 'Thread not found' })
  expect(await call('library.skill.list')).toMatchObject({ total: 1 })
  expect(await call('library.skill.get', { id: PRIVATE })).toEqual({ error: 'Skill not found' })
  expect(await call('library.comment', { threadId: PRIVATE, text: 'x' })).toEqual({ error: 'Thread not found' })
  expect(await call('library.thread.draft', { ...draft, visibility: GROUP })).toHaveProperty('error')
  agent.setPermission('group', true)
  expect(await call('library.thread.list')).toMatchObject({ total: 2 })
  agent.setPermission('read', false)
  expect(await call('library.thread.list')).toHaveProperty('error')
  expect(await call('library.skill.get', { id: PUBLIC })).toMatchObject({ files: [{ path: 'open/SKILL.md', text: 'steps' }], omitted: ['open/x.bin'] })
})

it('queues drafts until the user approves, edits or rejects them', async () => {
  const { agent, library, call } = setup()
  expect(await call('library.thread.draft', draft)).toEqual({ status: 'waiting_for_approval', requestId: expect.any(String) })
  expect(await call('library.comment', { threadId: PUBLIC, text: 'Nice' })).toEqual({ status: 'waiting_for_approval', requestId: expect.any(String) })
  expect(library.createThread).not.toHaveBeenCalled()
  const [reply, article] = agent.queue()
  agent.edit(article.id, { title: 'Better', text: 'Body 2' })
  expect(() => agent.edit(article.id, { title: '', text: 'Body' })).toThrow()
  library.createThread.mockRejectedValueOnce(new Error('offline'))
  await expect(agent.approve(article.id)).rejects.toThrow('offline')
  expect(agent.queue()).toHaveLength(2)
  await Promise.all([agent.approve(article.id), agent.approve(article.id)])
  expect(library.createThread).toHaveBeenCalledTimes(2)
  expect(library.createThread).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Better', text: 'Body 2', agent: true }))
  agent.reject(reply.id)
  expect(agent.queue()).toEqual([])
  expect(library.reply).not.toHaveBeenCalled()
  expect(agent.log().map(entry => entry.kind)).toEqual(['reject', 'post', 'comment', 'draft'])
})

it('posts unattended only when allowed, and still checks public posts while groups are readable', async () => {
  const { agent, library, call } = setup()
  agent.setPermission('post', true)
  expect(await call('library.thread.draft', draft)).toMatchObject({ status: 'published' })
  agent.setPermission('group', true)
  expect(await call('library.thread.draft', draft)).toEqual({ status: 'waiting_for_approval', requestId: expect.any(String) })
  expect(await call('library.comment', { threadId: PRIVATE, text: 'x' })).toMatchObject({ status: 'published' })
  expect(library.createThread).toHaveBeenCalledOnce()
  agent.setPermission('draft', false)
  expect(await call('library.thread.draft', { ...draft, visibility: GROUP })).toEqual({ error: expect.stringContaining('draft') })
  expect(library.createThread).toHaveBeenCalledOnce()
  expect(agent.owns('library.comment')).toBe(true)
  expect(agent.owns('project.create')).toBe(false)
  // Settings and requests survive a reload.
  const next = setup().agent
  expect(next.permissions()).toMatchObject({ post: true, group: true, draft: false })
  expect(next.queue()).toHaveLength(1)
})

it('treats members-only posts as limited: hidden by default, and never repeated beyond a group unchecked', async () => {
  const { agent, library, call } = setup()
  const { threads, skills, waiting } = library.view()
  const [open, members] = ['44444444-4444-4444-8444-444444444444', '55555555-5555-4555-8555-555555555555']
  library.view = () => ({ threads: [...threads, thread(members, 'Inside', MEMBERS_SCOPE)], skills: [...skills, { ...skills[0], id: open, name: 'inside', groupId: MEMBERS_SCOPE }], waiting })
  expect(await call('library.thread.list')).toMatchObject({ total: 1 })
  expect(await call('library.thread.get', { id: members })).toEqual({ error: 'Thread not found' })
  expect(await call('library.skill.get', { id: open })).toEqual({ error: 'Skill not found' })
  expect(await call('library.comment', { threadId: members, text: 'x' })).toEqual({ error: 'Thread not found' })
  // Writing for members reveals nothing, so it needs no permission to read limited posts.
  agent.setPermission('post', true)
  expect(await call('library.thread.draft', { ...draft, visibility: 'members' })).toMatchObject({ status: 'published' })
  expect(library.createThread).toHaveBeenLastCalledWith(expect.objectContaining({ groupId: MEMBERS_SCOPE }))
  agent.setPermission('group', true)
  expect(await call('library.thread.draft', { ...draft, visibility: 'members' })).toMatchObject({ status: 'waiting_for_approval' })
  expect(await call('library.comment', { threadId: members, text: 'x' })).toMatchObject({ status: 'waiting_for_approval' })
  const listed = (await call('library.thread.list')).items as JsonObject[]
  expect(listed.find(entry => entry.id === members)).toMatchObject({ visibility: 'members' })
  expect(JSON.stringify(listed)).not.toContain(MEMBERS_SCOPE)
})

it('tells agents which groups they may write to and what became of their posts', async () => {
  const { agent, library, call } = setup()
  expect(await call('library.group.list')).toHaveProperty('error')
  agent.setPermission('group', true)
  expect(await call('library.group.list')).toMatchObject({ total: 1, items: [{ id: GROUP, name: 'Moon', memberCount: 1, threads: 1 }] })
  const { requestId: first } = await call('library.thread.draft', { ...draft, visibility: GROUP })
  const { requestId: second } = await call('library.comment', { threadId: PRIVATE, text: 'x' })
  const statuses = async () => new Map(((await call('library.request.list')).items as JsonObject[]).map(({ id, status, publishedId }) => [id, { status, ...(publishedId && { publishedId }) }]))
  expect(await statuses()).toEqual(new Map([[first, { status: 'waiting' }], [second, { status: 'waiting' }]]))
  library.createThread.mockRejectedValueOnce(new Error('offline'))
  await expect(agent.approve(first as string)).rejects.toThrow()
  expect((await statuses()).get(first)).toEqual({ status: 'waiting' })
  await agent.approve(first as string)
  agent.reject(second as string)
  // The answer survives a reload, and says nothing about what was in the group.
  agent.setPermission('group', false)
  expect(JSON.stringify(await call('library.request.list'))).not.toContain('Hidden')
  expect(await statuses()).toEqual(new Map([[first, { status: 'published', publishedId: PUBLIC }], [second, { status: 'rejected' }]]))
})

it('works with the SDK\'s own server: schemas, risks, digests and confirmation', async () => {
  const { agent } = setup()
  const responses: JsonObject[] = []
  const encode = (value: object) => new TextEncoder().encode(JSON.stringify(value))
  const server = new McpServer({ namespace: 'gdm-world', confirm: request => agent.owns(request.name),
    transport: { send: bytes => { responses.push(JSON.parse(new TextDecoder().decode(bytes))) }, onMessage: () => () => {} } })
  agent.registerTools(server, toolError)
  let id = 0
  const rpc = async (method: string, params: object) => {
    const request = ++id
    await server.receive(encode({ jsonrpc: '2.0', id: request, method, params }))
    return await vi.waitFor(() => { const found = responses.find(entry => entry.id === request); if (!found) throw new Error('waiting'); return found })
  }
  await rpc('initialize', { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  await server.receive(encode({ jsonrpc: '2.0', method: 'notifications/initialized' }))
  const listed = server.catalog()
  expect(listed.filter(tool => toolRisk(tool.annotations) !== 'read').map(tool => [tool.name, toolRisk(tool.annotations)]))
    .toEqual([['library.comment', 'write'], ['library.thread.draft', 'write']])
  expect(listed.every(tool => publicToolName('gdm-world', tool.name) && tool.title)).toBe(true)
  const call = (name: string, args: object = {}) => rpc('tools/call', { name, arguments: args,
    _meta: { [DEFINITION_DIGEST_META]: definitionDigest(name, listed.find(tool => tool.name === name)!) } })
  expect(await call('library.thread.list', { limit: 1 })).toMatchObject({ result: { structuredContent: { total: 1 } } })
  expect(await call('library.thread.list', { limit: 0 })).toHaveProperty('error')
  expect(await call('library.thread.draft', draft)).toMatchObject({ result: { structuredContent: { status: 'waiting_for_approval' } } })
  agent.setPermission('comment', false)
  // The agent learns why, not just that the call failed.
  expect(await call('library.comment', { threadId: PUBLIC, text: 'x' })).toMatchObject({ result: { isError: true, content: [{ text: expect.stringContaining('turned off "comment"') }] } })
  expect(agent.queue()).toHaveLength(1)
  server.dispose()
})

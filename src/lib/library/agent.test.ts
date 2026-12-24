import { beforeEach, expect, it, vi } from 'vitest'
import type { JsonObject, ToolHandler } from '@tik-choco/mistlib-mcp'
import type { Catalog } from '../catalogStore'
import { deriveCatalog } from '../catalogStore'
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
  const catalog = { ...base, roles: new Map([[SELF, 'member' as const]]), groups: new Map([[GROUP, { members: [SELF] }]]) } as unknown as Catalog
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
  expect(await call('library.thread.draft', draft)).toEqual({ status: 'waiting_for_approval' })
  expect(await call('library.comment', { threadId: PUBLIC, text: 'Nice' })).toEqual({ status: 'waiting_for_approval' })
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
  expect(await call('library.thread.draft', draft)).toEqual({ status: 'waiting_for_approval' })
  expect(await call('library.comment', { threadId: PRIVATE, text: 'x' })).toMatchObject({ status: 'published' })
  expect(library.createThread).toHaveBeenCalledOnce()
  agent.setPermission('draft', false)
  expect(agent.mayWrite('library.thread.draft')).toBe(false)
  expect(agent.mayWrite('library.comment')).toBe(true)
  expect(agent.mayWrite('project.create')).toBe(false)
  // Settings and requests survive a reload.
  const next = setup().agent
  expect(next.permissions()).toMatchObject({ post: true, group: true, draft: false })
  expect(next.queue()).toHaveLength(1)
})

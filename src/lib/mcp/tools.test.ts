import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFINITION_DIGEST_META, definitionDigest, McpServer } from '@tik-choco/mistlib-mcp/mcp'
import { MCP_VERSION, publicToolName } from '@tik-choco/mistlib-mcp/wire'
import { createDidIdentity } from '../../crypto/didIdentity'
import { approve, PROJECT_ID, revoke, upsert } from '../../test/fixtures'
import { deriveCatalog } from '../catalogStore'
import { LIMITS, makeWire } from '../wires'
import { MAX_OUTPUT_BYTES, MCP_NAMESPACE, registerCatalogTools } from './tools'

const SECOND_ID = '190b17ef-7ad2-43e4-b374-351e89cc5c45'
const GROUP_ID = '190b17ef-7ad2-43e4-b374-351e89cc5c46'
let server: McpServer
let responses: Record<string, unknown>[]
let requestId: number
let catalog: ReturnType<typeof deriveCatalog>
const encode = (value: object) => new TextEncoder().encode(JSON.stringify(value))
async function rpc(method: string, params: object = {}) {
  const id = ++requestId
  await server.receive(encode({ jsonrpc: '2.0', id, method, params }))
  await vi.waitFor(() => expect(responses.some(response => response.id === id)).toBe(true))
  return responses.find(response => response.id === id)!
}
const call = (name: string, args: object = {}) => {
  const tool = server.catalog().find(tool => tool.name === name)
  return rpc('tools/call', { name, arguments: args,
    _meta: { [DEFINITION_DIGEST_META]: tool && definitionDigest(name, tool) } })
}

beforeEach(async () => {
  const root = await createDidIdentity()
  const author = await createDidIdentity()
  const stranger = await createDidIdentity()
  const grant = await approve(root, author, 'member', 10)
  const project = await upsert(author, { groupId: GROUP_ID, lang: 'ja', kind: 'game', gameUrl: 'https://example.com/game', vrchatWorld: true,
    highlights: ['電車の旅'], bgmUrl: 'https://example.com/song.mp3',
    reviewQuestion: '時刻表は見やすかったですか？',
    translations: { en: { title: 'Railway', summary: 'Train schedules', description: 'Details' } },
    recruitment: { roles: ['tester'], description: 'Test the app', contact: 'public@example.com' },
  })
  const other = await upsert(author, { projectId: SECOND_ID, title: 'Game', tags: ['game'], updatedAt: 30 })
  const hidden = await upsert(stranger, { projectId: crypto.randomUUID(), title: 'Hidden', vrchatWorld: true })
  const group = await makeWire(author, { type: 'gdmw:group-upsert', groupId: GROUP_ID, name: 'Team',
    bio: 'Creatives', members: [], createdAt: 15, updatedAt: 15, rev: 1 })
  catalog = deriveCatalog([grant, project, other, hidden, group], [root.did], 100)
  responses = []
  requestId = 0
  server = new McpServer({ namespace: MCP_NAMESPACE, transport: {
    send: bytes => { responses.push(JSON.parse(new TextDecoder().decode(bytes))) }, onMessage: () => () => {},
  } })
  registerCatalogTools(server, () => catalog)
  await rpc('initialize', { protocolVersion: MCP_VERSION, capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  await server.receive(encode({ jsonrpc: '2.0', method: 'notifications/initialized' }))
})
afterEach(() => { server?.dispose() })

it('registers only the four read-only local names, with the namespace mapped by the gateway', async () => {
  const tools = server.catalog()
  expect(tools.map(tool => publicToolName(MCP_NAMESPACE, tool.name))).toEqual([
    'gdm-world__group.list', 'gdm-world__project.get', 'gdm-world__project.list', 'gdm-world__project.search',
  ])
  expect(tools.every(tool => tool.annotations?.readOnlyHint === true && tool.inputSchema.additionalProperties === false)).toBe(true)
})

it('lists verified projects in stable order with pagination and no raw records', async () => {
  expect(await call('project.list', { limit: 1 })).toMatchObject({ result: { structuredContent: {
    total: 2, offset: 0, nextOffset: 1, items: [{ id: SECOND_ID, title: 'Game', recruiting: false }],
  } } })
  const next = await call('project.list', { offset: 1, limit: 1 })
  expect(next).toMatchObject({ result: { structuredContent: {
    total: 2, offset: 1, nextOffset: null, items: [{ id: PROJECT_ID, recruiting: true, groupId: GROUP_ID }],
  } } })
  expect(JSON.stringify(next)).not.toContain('signature')
  expect(await call('project.list', { offset: 99 })).toMatchObject({ result: { structuredContent: { items: [], nextOffset: null } } })
})

it('searches translated title, summary, tags, and recruiting status through the catalog search', async () => {
  for (const query of [' RAILWAY ', 'train schedules', 'ツール', '時刻表']) {
    expect(await call('project.search', { query, recruitingOnly: true })).toMatchObject({ result: { structuredContent: {
      total: 1, items: [{ id: PROJECT_ID }],
    } } })
  }
  expect(await call('project.search', { tag: 'game', recruitingOnly: true })).toMatchObject({ result: { structuredContent: { total: 0 } } })
  expect(await call('project.search', { tag: 'game' })).toMatchObject({ result: { structuredContent: { total: 1, items: [{ id: SECOND_ID }] } } })
})

it('returns current project details including recruitment and the reviewer question, and rejects invalid IDs', async () => {
  expect(await call('project.get', { id: PROJECT_ID })).toMatchObject({ result: { structuredContent: {
    id: PROJECT_ID, description: '**電車**', translations: { en: { title: 'Railway' } }, url: 'https://example.com/', gameUrl: 'https://example.com/game',
    kind: 'game',
    highlights: ['電車の旅'], bgmUrl: 'https://example.com/song.mp3', reviewQuestion: '時刻表は見やすかったですか？',
    recruitment: { roles: ['tester'], description: 'Test the app', contact: 'public@example.com' },
  } } })
  const plain = await call('project.get', { id: SECOND_ID })
  expect(plain).toMatchObject({ result: { structuredContent: { recruitment: null } } })
  expect(plain).not.toHaveProperty('result.structuredContent.kind')
  expect(plain).not.toHaveProperty('result.structuredContent.reviewQuestion')
  expect(server.catalog().find(tool => tool.name === 'project.get')?.description).toContain('reviewQuestion')
  expect(await call('project.get', { id: 'x'.repeat(36) })).toMatchObject({ result: { isError: true } })
  const author = catalog.projects.get(PROJECT_ID)!
  // The view can change after registration: the handler must consult it per call.
  catalog.projects.delete(author.projectId)
  expect(await call('project.get', { id: PROJECT_ID })).toMatchObject({ result: { isError: true } })
})

it('shows vrchatWorld in lists and details only for projects that chose it', async () => {
  const list = await call('project.list') as { result: { structuredContent: { items: Record<string, unknown>[] } } }
  const [plain, vrchat] = list.result.structuredContent.items
  expect(vrchat).toMatchObject({ id: PROJECT_ID, vrchatWorld: true })
  expect(plain).toMatchObject({ id: SECOND_ID })
  expect(plain).not.toHaveProperty('vrchatWorld')
  expect(await call('project.get', { id: PROJECT_ID })).toMatchObject({ result: { structuredContent: { vrchatWorld: true } } })
  const plainDetail = await call('project.get', { id: SECOND_ID })
  expect(plainDetail).toMatchObject({ result: { structuredContent: { id: SECOND_ID } } })
  expect(plainDetail).not.toHaveProperty('result.structuredContent.vrchatWorld')
  const tool = server.catalog().find(tool => tool.name === 'project.get')!
  expect(tool.description).toContain('vrchatWorld')
})

it('filters list and search to verified VRChat opt-ins before paginating', async () => {
  const only = { result: { structuredContent: { total: 1, nextOffset: null, items: [{ id: PROJECT_ID, vrchatWorld: true }] } } }
  expect(await call('project.list', { vrchatOnly: true })).toMatchObject(only)
  expect(await call('project.search', { vrchatOnly: true })).toMatchObject(only)
  expect(await call('project.search', { vrchatOnly: true, query: 'ツール' })).toMatchObject(only)
  expect(await call('project.search', { vrchatOnly: true, tag: 'game' })).toMatchObject({ result: { structuredContent: { total: 0 } } })
  expect(await call('project.list', { vrchatOnly: true, offset: 1 })).toMatchObject({ result: { structuredContent: { total: 1, items: [], nextOffset: null } } })
  expect(await call('project.list', { vrchatOnly: false })).toMatchObject({ result: { structuredContent: { total: 2 } } })
  expect(await call('project.list', { vrchatOnly: 'true' })).toMatchObject({ error: { code: -32602 } })
  expect(await call('project.search', { vrchatOnly: 1 })).toMatchObject({ error: { code: -32602 } })
})

it('lists visible groups, not pending invitations or signed metadata', async () => {
  expect(await call('group.list')).toMatchObject({ result: { structuredContent: {
    total: 1, items: [{ id: GROUP_ID, name: 'Team', bio: 'Creatives', memberCount: 1 }], nextOffset: null,
  } } })
})

it('rejects bad argument shapes, unknown fields and out-of-range values via SDK JSON Schema', async () => {
  for (const [name, args] of [
    ['project.list', { limit: 51 }], ['project.list', { offset: -1 }], ['project.list', { limit: 2.5 }],
    ['project.list', { sort: 'title' }], ['project.list', { extra: true }],
    ['project.search', { query: 1 }], ['project.search', { query: 'x'.repeat(LIMITS.summary + 1) }],
    ['project.search', { recruitingOnly: 'true' }], ['project.search', { tag: 'x'.repeat(LIMITS.tag + 1) }],
    ['project.get', {}], ['project.get', { id: 'short' }], ['group.list', { limit: 0 }], ['group.list', { unexpected: 1 }],
  ] as const) {
    expect(await call(name, args)).toMatchObject({ error: { code: -32602 } })
  }
})

it('keeps large list results under the byte limit and continues at the next offset', async () => {
  const sample = catalog.projects.get(PROJECT_ID)!
  catalog.projects = new Map(Array.from({ length: 50 }, () => {
    const projectId = crypto.randomUUID()
    return [projectId, { ...sample, projectId, title: '漢'.repeat(LIMITS.title), summary: '漢'.repeat(LIMITS.summary),
      tags: Array.from({ length: LIMITS.tags }, (_, i) => `${i}${'漢'.repeat(LIMITS.tag - 1)}`) }]
  }))
  const response = await call('project.list', { limit: 50 }) as { result: { structuredContent: { items: unknown[]; nextOffset: number } } }
  const result = response.result.structuredContent
  expect(encode(result).length).toBeLessThanOrEqual(MAX_OUTPUT_BYTES)
  expect(result.items.length).toBeGreaterThan(0)
  expect(result.items.length).toBeLessThan(50)
  expect(result.nextOffset).toBe(result.items.length)
  expect(await call('project.list', { offset: result.nextOffset, limit: 50 })).toMatchObject({ result: { structuredContent: { total: 50, nextOffset: null } } })
})

it('reports the audience in lists and details and filters by it, reading unknown values as all ages', async () => {
  const ADULT_ID = '190b17ef-7ad2-43e4-b374-351e89cc5c47'
  const FUTURE_ID = '190b17ef-7ad2-43e4-b374-351e89cc5c48'
  const base = catalog.projects.get(SECOND_ID)!
  catalog.projects.set(ADULT_ID, { ...base, projectId: ADULT_ID, title: 'Mature', updatedAt: 40, contentRating: 'adult' })
  catalog.projects.set(FUTURE_ID, { ...base, projectId: FUTURE_ID, title: 'Future', updatedAt: 20, contentRating: 'explicit' } as unknown as typeof base)
  const items = async (name: string, args: object = {}) => {
    const response = await call(name, args) as { result: { structuredContent: { total: number; items: { id: string; contentRating: string }[] } } }
    return response.result.structuredContent
  }
  const everything = await items('project.list')
  expect(everything.total).toBe(4)
  expect(Object.fromEntries(everything.items.map(item => [item.id, item.contentRating])))
    .toEqual({ [ADULT_ID]: 'adult', [SECOND_ID]: 'all', [PROJECT_ID]: 'all', [FUTURE_ID]: 'all' })
  expect((await items('project.list', { contentRating: 'adult' })).items.map(item => item.id)).toEqual([ADULT_ID])
  expect((await items('project.list', { contentRating: 'all' })).total).toBe(3)
  expect((await items('project.search', { contentRating: 'adult', query: 'mature' })).total).toBe(1)
  // The only work tagged ツール is all ages.
  expect((await items('project.search', { contentRating: 'adult', query: 'ツール' })).total).toBe(0)
  expect((await items('project.search', { contentRating: 'all', query: 'ツール' })).items.map(item => item.id)).toEqual([PROJECT_ID])
  expect((await items('project.search', { contentRating: 'adult', tag: 'game' })).items.map(item => item.id)).toEqual([ADULT_ID])
  expect((await items('project.search', { contentRating: 'all', query: 'future' })).total).toBe(1)
  expect(await call('project.get', { id: ADULT_ID })).toMatchObject({ result: { structuredContent: { id: ADULT_ID, contentRating: 'adult' } } })
  expect(await call('project.get', { id: SECOND_ID })).toMatchObject({ result: { structuredContent: { contentRating: 'all' } } })
  expect(await call('project.list', { contentRating: 'teen' })).toMatchObject({ error: { code: -32602 } })
  expect(await call('project.search', { contentRating: true })).toMatchObject({ error: { code: -32602 } })
})

it('does not return a project after revocation', async () => {
  const root = await createDidIdentity()
  const author = await createDidIdentity()
  catalog = deriveCatalog([await approve(root, author, 'member', 10), await upsert(author), await revoke(root, author, 30)], [root.did], 100)
  expect(await call('project.list')).toMatchObject({ result: { structuredContent: { total: 0 } } })
  expect(await call('project.get', { id: PROJECT_ID })).toMatchObject({ result: { isError: true } })
})

it('never hands works limited to members or a group to agents', async () => {
  catalog.projects.set(SECOND_ID, { ...catalog.projects.get(SECOND_ID)!, visibility: 'members' })
  for (const name of ['project.list', 'project.search']) {
    const response = await call(name)
    expect(response).toMatchObject({ result: { structuredContent: { total: 1, items: [{ id: PROJECT_ID }] } } })
  }
  expect(await call('project.get', { id: SECOND_ID })).toMatchObject({ result: { isError: true } })
})

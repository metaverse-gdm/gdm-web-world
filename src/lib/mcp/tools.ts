import { toolResult } from '@tik-choco/mistlib-mcp/mcp'
import type { JsonObject, JsonSchema, Provider, ToolDefinition, ToolHandler } from '@tik-choco/mistlib-mcp'
import { projectGroup } from '../catalogStore'
import type { Catalog, GroupView } from '../catalogStore'
import { getProfile } from '../identity'
import { isAdultWork } from '../adultContent'
import { searchProjects } from '../projectSearch'
import { explicitProjectKind } from '../projectKind'
import { compareStrings } from '../wireSign'
import { LIMITS, personId, validId } from '../wires'
import type { ProjectRecord } from '../wires'
import { createProperties, updateProperties } from './write'
import type { createProjectWriter } from './write'

export const MCP_NAMESPACE = 'gdm-world'
export const MAX_PAGE_SIZE = 50
export const MAX_OUTPUT_BYTES = 64 * 1024
const DEFAULT_PAGE_SIZE = 20
const encoder = new TextEncoder()
const bytes = (value: JsonObject) => encoder.encode(JSON.stringify(value)).length
const pageProperties = {
  offset: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
  limit: { type: 'integer', minimum: 1, maximum: MAX_PAGE_SIZE },
}
const sortProperty = { type: 'string', enum: ['updatedAt', 'createdAt'] }
const vrchatOnlyProperty = { type: 'boolean', description: 'When true, return only projects whose author wants them published to a VRChat world.' }
const contentRatingProperty = {
  type: 'string', enum: ['all', 'adult'],
  description: 'Filter by audience: adult returns only works the author marked as adult (18+), all returns only the others. Omit to return both.',
}
const schema = (properties: JsonObject, required: string[] = []): JsonSchema => ({
  type: 'object', properties, required, additionalProperties: false,
})
const definition = (description: string, inputSchema: JsonSchema): ToolDefinition => ({
  description, inputSchema, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
})
export const toolError = (text: string) => toolResult({ content: [{ type: 'text', text }], isError: true })

function page<T>(entries: readonly T[], args: JsonObject, project: (entry: T) => JsonObject) {
  const offset = (args.offset as number | undefined) ?? 0
  const limit = (args.limit as number | undefined) ?? DEFAULT_PAGE_SIZE
  const items: JsonObject[] = []
  const result = (): JsonObject => ({
    items, total: entries.length, offset, nextOffset: offset + items.length < entries.length ? offset + items.length : null,
  })
  for (const entry of entries.slice(offset, offset + limit)) {
    items.push(project(entry))
    if (bytes(result()) > MAX_OUTPUT_BYTES) {
      items.pop()
      break
    }
  }
  return result()
}

/** Works limited to members or a group stay on this device: an agent may pass on whatever it reads. */
const publicProjects = (catalog: Catalog) => [...catalog.projects.values()].filter(project => !project.visibility)

function projectSummary(catalog: Catalog, project: ProjectRecord): JsonObject {
  const group = projectGroup(catalog, project)
  const kind = explicitProjectKind(project)
  return {
    id: project.projectId, title: project.title, summary: project.summary, tags: project.tags,
    createdAt: project.createdAt, updatedAt: project.updatedAt, recruiting: !!project.recruitment,
    ...(project.lang ? { lang: project.lang } : {}),
    ...(kind ? { kind } : {}),
    ...(project.vrchatWorld === true ? { vrchatWorld: true } : {}),
    // Absent or unrecognized values are all ages.
    contentRating: isAdultWork(project) ? 'adult' : 'all',
    ...(group ? { groupId: group.record.groupId } : {}),
  }
}

function projectDetail(catalog: Catalog, project: ProjectRecord): JsonObject {
  const authorId = personId(project)
  const authorName = getProfile(authorId, catalog)?.displayName
  return {
    ...projectSummary(catalog, project), description: project.description,
    authorId, ...(authorName ? { authorName } : {}),
    ...(project.translations ? { translations: project.translations } : {}),
    ...(project.url ? { url: project.url } : {}), ...(project.repoUrl ? { repoUrl: project.repoUrl } : {}),
    ...(project.gameUrl ? { gameUrl: project.gameUrl } : {}),
    ...(project.bgmUrl ? { bgmUrl: project.bgmUrl } : {}),
    ...(project.highlights ? { highlights: project.highlights } : {}),
    ...(project.reviewQuestion ? { reviewQuestion: project.reviewQuestion } : {}),
    ...(project.thumbnailCid ? { thumbnailCid: project.thumbnailCid } : {}),
    ...(project.thumbnailUrl ? { thumbnailUrl: project.thumbnailUrl } : {}),
    ...(project.media ? { media: project.media } : {}),
    recruitment: project.recruitment ?? null,
  }
}

function groupSummary({ record, members }: GroupView): JsonObject {
  return {
    id: record.groupId, name: record.name, bio: record.bio ?? '', memberCount: members.length,
    createdAt: record.createdAt, updatedAt: record.updatedAt,
    ...(record.avatarCid ? { avatarCid: record.avatarCid } : {}),
  }
}

/** Only publish the live, verified catalog, not raw wires, local drafts or approval requests. */
export function registerCatalogTools(provider: Pick<Provider, 'registerTool'>, getCatalog: () => Catalog) {
  function register(name: string, def: ToolDefinition, handler: ToolHandler) {
    provider.registerTool(name, def, (args, context) => {
      context.signal.throwIfAborted()
      return handler(args, context)
    })
  }
  register('project.list', definition('List published projects, newest first, with offset pagination.', schema({
    ...pageProperties, sort: sortProperty, vrchatOnly: vrchatOnlyProperty, contentRating: contentRatingProperty,
  })), args => {
    const catalog = getCatalog()
    return page(searchProjects(publicProjects(catalog), {
      sort: args.sort as 'updatedAt' | 'createdAt' | undefined,
      vrchatOnly: args.vrchatOnly as boolean | undefined,
      contentRating: args.contentRating as 'adult' | 'all' | undefined,
    }), args, project => projectSummary(catalog, project))
  })
  register('project.search', definition('Search published projects by title, summary (including translations) and tags, with filters for recruitment, VRChat world publication preference and audience (contentRating: all or adult).', schema({
    ...pageProperties, sort: sortProperty, query: { type: 'string', maxLength: LIMITS.summary },
    tag: { type: 'string', maxLength: LIMITS.tag }, recruitingOnly: { type: 'boolean' },
    vrchatOnly: vrchatOnlyProperty, contentRating: contentRatingProperty,
  })), args => {
    const catalog = getCatalog()
    return page(searchProjects(publicProjects(catalog), {
      query: args.query as string | undefined, tag: args.tag as string | undefined,
      recruitingOnly: args.recruitingOnly as boolean | undefined,
      vrchatOnly: args.vrchatOnly as boolean | undefined,
      contentRating: args.contentRating as 'adult' | 'all' | undefined,
      sort: args.sort as 'updatedAt' | 'createdAt' | undefined,
    }), args, project => projectSummary(catalog, project))
  })
  register('project.get', definition('Get a published project by ID, including its optional kind, official page (url), playable game URL (gameUrl), and public recruitment information. The contentRating field is adult for works the author marked as adult (18+) and all otherwise. The vrchatWorld field is present and set to true when the author wishes to publish the project to a VRChat world. The reviewQuestion field is included when the author has set a question for reviewers.', schema({
    id: { type: 'string', minLength: 36, maxLength: 36 },
  }, ['id'])), args => {
    if (!validId(args.id)) return toolError('Invalid project ID')
    const catalog = getCatalog()
    const project = catalog.projects.get(args.id)
    if (!project || project.visibility) return toolError('Project not found')
    const result = projectDetail(catalog, project)
    return bytes(result) <= MAX_OUTPUT_BYTES ? result : toolError('Project detail exceeds output size limit')
  })
  register('group.list', definition('List published groups with their current member counts, with offset pagination.', schema(pageProperties)), args => {
    const groups = [...getCatalog().groups.values()].sort((a, b) => b.record.updatedAt - a.record.updatedAt
      || compareStrings(a.record.groupId, b.record.groupId))
    return page(groups, args, groupSummary)
  })
}

export function registerWriteTools(provider: Pick<Provider, 'registerTool'>, getCatalog: () => Catalog, writer: ReturnType<typeof createProjectWriter>) {
  const annotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }
  const handler: ToolHandler = async (_args, context) => {
    try {
      const projectId = await writer.publish(context)
      const catalog = getCatalog()
      const project = catalog.projects.get(projectId)
      if (!project) return toolError('Published project is not currently visible')
      const result = { projectId, ...projectDetail(catalog, project) }
      return bytes(result) <= MAX_OUTPUT_BYTES ? result : toolError('Project detail exceeds output size limit')
    } catch {
      return toolError('Project could not be saved; confirmation, permission or project state changed')
    }
  }
  const removeCreate = provider.registerTool('project.create', {
    description: 'Publish a new project after explicit browser confirmation. Title and summary are required. Description and tags default to empty. Optional kind is game, tool, or art. Optional contentRating is adult for works that are not for people under 18, or all (the default). Set vrchatWorld to true to record the author’s preference for VRChat world publication. This does not publish the project to VRChat or integrate with VRChat. Use reviewQuestion to ask an optional question near the review input. Use url for the official website and gameUrl for the playable game. Media and thumbnail URLs must use HTTPS.',
    inputSchema: schema(createProperties, ['title', 'summary']), annotations,
  }, handler)
  try {
    const removeUpdate = provider.registerTool('project.update', {
      description: 'Edit your own published project after explicit browser confirmation. Only supplied fields change. Use null to clear an optional field, including kind, url (official website), gameUrl (playable game), recruitment, contentRating (back to all ages), vrchatWorld, and reviewQuestion (the author’s question for reviewers). Fields you do not supply, including contentRating, keep their current value. The vrchatWorld field records the author’s preference for VRChat world publication. This does not publish the project to VRChat or integrate with VRChat. Nested objects and arrays replace the whole field.',
      inputSchema: { ...schema(updateProperties, ['projectId']), minProperties: 2 },
      annotations: { ...annotations, destructiveHint: true },
    }, handler)
    return () => { removeUpdate(); removeCreate() }
  } catch (reason) {
    removeCreate()
    throw reason
  }
}

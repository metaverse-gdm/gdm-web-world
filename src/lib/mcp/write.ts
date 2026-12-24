import type { ConfirmRequest, JsonObject, ToolContext } from '@tik-choco/mistlib-mcp'
import type { Catalog } from '../catalogStore'
import { languages } from '../languages'
import { contentRatings, LIMITS, personId, projectFieldKeys, projectKinds, validContentRating, validId, validProjectFields } from '../wires'
import { explicitProjectKind } from '../projectKind'
import type { ProjectFields } from '../wires'

// Provider 0.1.0 has a fixed 30-second call deadline. Deny before that deadline.
export const APPROVAL_TIMEOUT_MS = 25_000
const string = (maxLength: number, minLength = 0) => ({ type: 'string', minLength, maxLength })
const list = (items: JsonObject, maxItems: number, minItems = 0) => ({ type: 'array', items, maxItems, minItems })
const object = (properties: JsonObject, required: string[] = []) => ({
  type: 'object', properties, required, additionalProperties: false,
})
const nullable = (value: JsonObject) => ({ anyOf: [value, { type: 'null' }] })
const text = {
  title: string(LIMITS.title, 1), summary: string(LIMITS.summary, 1), description: string(LIMITS.description),
}
const id = string(36, 36)
const optional = {
  kind: { type: 'string', enum: [...projectKinds], description: 'Optional category: game, tool, or art.' },
  lang: { type: 'string', enum: [...languages] },
  translations: { ...object(Object.fromEntries(languages.map(lang => [lang, object(text, Object.keys(text))]))), maxProperties: 2 },
  url: { ...string(LIMITS.url, 1), description: 'Official project website URL (HTTP or HTTPS); opens in a new tab.' },
  gameUrl: { ...string(LIMITS.url, 1), description: 'Browser-playable game URL (HTTP or HTTPS); used for in-site Play or Open with mistl.' },
  bgmUrl: { ...string(LIMITS.url, 1), description: 'Direct audio URL (HTTP or HTTPS) for background music on the project detail page.' },
  highlights: { ...list({ type: 'string', minLength: 1, description: 'Trimmed plain text, 1–40 grapheme clusters.' }, LIMITS.highlights, 1), description: 'Author-written card captions; omit to use automatic highlights.' },
  repoUrl: string(LIMITS.url, 1), thumbnailUrl: string(LIMITS.url, 1),
  media: list(object({ url: string(LIMITS.url, 1) }, ['url']), LIMITS.media, 1),
  groupId: id,
  recruitment: object({
    roles: { ...list(string(LIMITS.recruitmentRole, 1), LIMITS.recruitmentRoles), uniqueItems: true },
    description: string(LIMITS.recruitmentDescription), contact: string(LIMITS.recruitmentContact, 1),
  }, ['roles', 'description']),
  vrchatWorld: {
    type: 'boolean',
    description: 'Records the author’s preference for publication to a VRChat world. This does not publish the project to VRChat or integrate with VRChat. Set it with true and clear it with false or, on update, null.',
  },
  contentRating: {
    type: 'string', enum: [...contentRatings, 'all'],
    description: 'Audience of the project. Use adult for works the author marks as adult (18+), whose images and videos are not shown to viewers until they declare their age. Use all, or on update null, for all ages, which is the default when omitted.',
  },
  reviewQuestion: { ...string(LIMITS.reviewQuestion, 1), description: 'Trimmed, single-line author question shown near the review input. Answers are posted as ordinary reviews.' },
}
const requiredFields = { ...text, tags: { ...list(string(LIMITS.tag, 1), LIMITS.tags), uniqueItems: true } }
export const createProperties = { ...requiredFields, ...optional }
export const updateProperties = { projectId: id, ...requiredFields,
  ...Object.fromEntries(Object.entries(optional).map(([key, value]) => [key, nullable(value)])) }

// Keep signed fields such as thumbnailCid that callers cannot supply through MCP.
export function projectFields(project: ProjectFields): ProjectFields {
  return Object.fromEntries(projectFieldKeys
    .filter(key => key === 'kind' ? explicitProjectKind(project) !== undefined
      : key === 'contentRating' ? validContentRating(project.contentRating)
        : project[key] !== undefined)
    .map(key => [key, project[key]])) as ProjectFields
}

export type ProjectApproval = {
  approvalId: number
  fingerprint: string
  authorId: string
  projectId?: string
  before?: ProjectFields
  fields: ProjectFields
}
type Prepared = ProjectApproval & { signature?: string }
type Pending = {
  request: ConfirmRequest
  fingerprint: string
  deadline: number
  resolve(approved: boolean): void
  timer: ReturnType<typeof setTimeout>
  abort(): void
  prepared?: Prepared
  approved: boolean
}
export type ProjectWriteAccess = {
  getCatalog(): Catalog
  selfId(): string
  allowed(): boolean
  saveProject(fields: ProjectFields, id: string | undefined, guard: () => void): Promise<string>
  changed(): void
}

/** Keep the reviewed snapshot bound to the SDK's per-call signal, not to an
 * untrusted request ID. Serialize review and publication, including cancellation. */
export function createProjectWriter(access: ProjectWriteAccess) {
  const queue: Pending[] = []
  let nextApprovalId = 0
  const eligible = () => access.allowed() && !document.hidden
  const head = () => queue[0]
  function prepare(request: ConfirmRequest, fingerprint: string): Prepared | undefined {
    const args = request.arguments
    const updating = request.name === 'project.update'
    if (!updating && request.name !== 'project.create') return
    const authorId = access.selfId()
    const catalog = access.getCatalog()
    if (!catalog.roles.get(authorId)) return
    const projectId = updating ? args.projectId : undefined
    const previous = validId(projectId) ? catalog.projects.get(projectId) : undefined
    // Works that are not public are neither shown to agents nor changed by them.
    if (updating && (!previous || previous.visibility || personId(previous) !== authorId)) return
    const before = previous && projectFields(previous)
    const candidate: Record<string, unknown> = before ? { ...before } : { description: '', tags: [] }
    for (const key of Object.keys(createProperties)) {
      if (!Object.hasOwn(args, key)) continue
      const value = args[key]
      if ((value === null && updating && Object.hasOwn(optional, key)) || (key === 'vrchatWorld' && value === false)
        || (key === 'contentRating' && value === 'all')) {
        delete candidate[key]
      } else {
        candidate[key] = value
      }
    }
    if (!validProjectFields(candidate)) return
    const fields = candidate as ProjectFields
    if (fields.groupId && !catalog.groups.get(fields.groupId)?.members.includes(authorId)) return
    return { approvalId: ++nextApprovalId, fingerprint, authorId, projectId: previous?.projectId, before, fields, signature: previous?.signature }
  }
  function finish(entry: Pending) {
    const index = queue.indexOf(entry)
    if (index === -1) return
    queue.splice(index, 1)
    clearTimeout(entry.timer)
    entry.request.signal.removeEventListener('abort', entry.abort)
    entry.resolve(false)
    if (!queue.length) document.removeEventListener('visibilitychange', visibilityChanged)
    if (index === 0) advance()
  }
  function cancelAll() {
    if (!queue.length) return
    for (const entry of queue.splice(0)) {
      clearTimeout(entry.timer)
      entry.request.signal.removeEventListener('abort', entry.abort)
      entry.resolve(false)
    }
    document.removeEventListener('visibilitychange', visibilityChanged)
    access.changed()
  }
  function visibilityChanged() { if (document.hidden) cancelAll() }
  function advance() {
    const entry = head()
    if (entry) {
      if (!eligible() || entry.request.signal.aborted || Date.now() >= entry.deadline) { finish(entry); return }
      entry.prepared = prepare(entry.request, entry.fingerprint)
      if (!entry.prepared) { finish(entry); return }
    }
    access.changed()
  }
  function check(entry: Pending) {
    const approved = entry.prepared!
    const catalog = access.getCatalog()
    if (head() !== entry || !entry.approved || !eligible() || entry.request.signal.aborted || Date.now() >= entry.deadline
      || access.selfId() !== approved.authorId || !catalog.roles.get(approved.authorId)
      || (approved.projectId && catalog.projects.get(approved.projectId)?.signature !== approved.signature)
      || (approved.fields.groupId && !catalog.groups.get(approved.fields.groupId)?.members.includes(approved.authorId))) {
      throw new Error('Confirmation denied or project changed; retry the request')
    }
  }
  return {
    getApproval: (): ProjectApproval | undefined => head()?.approved ? undefined : head()?.prepared,
    confirm(request: ConfirmRequest, fingerprint: string): Promise<boolean> {
      if (!eligible() || !fingerprint || request.signal.aborted) return Promise.resolve(false)
      return new Promise(resolve => {
        const entry: Pending = {
          request, fingerprint, resolve, approved: false, deadline: Date.now() + APPROVAL_TIMEOUT_MS,
          timer: setTimeout(() => finish(entry), APPROVAL_TIMEOUT_MS), abort: () => finish(entry),
        }
        request.signal.addEventListener('abort', entry.abort, { once: true })
        queue.push(entry)
        document.addEventListener('visibilitychange', visibilityChanged)
        if (queue.length === 1) advance()
      })
    },
    decide(approval: ProjectApproval, accepted: boolean) {
      const entry = head()
      if (!entry || entry.prepared !== approval || entry.approved) return
      if (!accepted || !eligible() || entry.request.signal.aborted || Date.now() >= entry.deadline) { finish(entry); return }
      entry.approved = true
      entry.resolve(true)
      access.changed()
    },
    async publish(context: ToolContext) {
      const entry = head()
      if (!entry || !entry.prepared || entry.request.signal !== context.signal) throw new Error('Confirmation denied')
      try {
        check(entry)
        return await access.saveProject(entry.prepared.fields, entry.prepared.projectId, () => check(entry))
      } finally { finish(entry) }
    },
    cancelAll,
  }
}

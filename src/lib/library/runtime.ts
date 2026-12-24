import type { DidIdentity } from '../../crypto/didIdentity'
import type { Catalog } from '../catalogStore'
import { getImageBlob } from '../imageBlobs'
import { pinBlob } from '../mistClient'
import { LIMITS, makeWire, personId, validReplyBody, validSkillBody, validThreadBody } from '../wires'
import type { LibraryItem, LibraryMarkName, LibraryPayload, LibraryReply, LibrarySkill, LibraryThread, ReplyBody, SkillBody, ThreadBody, VerifiedRecord } from '../wires'
import type { ReplyRecord, SkillRecord, ThreadRecord } from './index'
import { createGroupKey, deviceKey, openBody, packFile, sealBody, sha256, unpackFile, unwrapGroupKey, wrapGroupKey } from './seal'
import type { DeviceKey, GroupKey, SealContext } from './seal'
import { nextVersion, packSkill, skillFileName } from './skillPackage'
import { viewLibrary } from './view'
import type { LibraryView } from './view'

export const SKILL_BLOB_NAME = 'gdm-world-skill'
/** Members share the work of handing keys to newcomers; a random wait keeps them from all doing it at once. */
const GRANT_DELAY_MS = [1_500, 8_000] as const
const NEEDS_GROUP = '参加しているグループを選んでください。'
const INVALID = '入力内容を確認してください。'
const MISSING_THREAD = 'このスレッドは見つかりません。'
const MISSING_SKILL = 'この Skill は見つかりません。'
const CANNOT_DELETE = 'この書き込みを削除できません。'

type Options = {
  readonly identity: DidIdentity
  selfId(): string
  catalog(): Catalog
  /** Resolves when the records stored on this device have been read. */
  ready: Promise<void>
  /** Signs in as the approved person or throws the usual error. */
  requireMember(): string
  requireSamePerson(wire: VerifiedRecord, id: string): void
  publish(wire: VerifiedRecord): void
  changed(): void
}
type Unscoped<T> = T extends unknown ? Omit<T, 'body' | 'sealed'> : never
type Sealable = ThreadRecord | ReplyRecord | SkillRecord
export type NewThread = Omit<ThreadBody, 'agent'> & { groupId?: string; agent?: boolean }
export type NewReply = { text: string; agent?: boolean }
export type NewSkill = { projectId?: string; threadId?: string; groupId?: string }

const contextOf = (record: Sealable): SealContext => ({
  type: record.type, fromId: record.fromId, createdAt: record.createdAt,
  ...(record.type === 'gdmw:library-thread' ? { id: record.threadId }
    : record.type === 'gdmw:library-reply' ? { id: record.replyId, parent: record.threadId } : { id: record.skillId, parent: record.file }),
})
const validFor = (record: Sealable, body: unknown) => record.type === 'gdmw:library-thread' ? validThreadBody(body)
  : record.type === 'gdmw:library-reply' ? validReplyBody(body) : validSkillBody(body)

export function createLibraryRuntime(options: Options) {
  const keys = new Map<string, GroupKey>()
  const keyName = (groupId: string, keyId: string) => `${groupId} ${keyId}`
  /** Opened bodies by record signature; `null` marks one that can never be opened. */
  const opened = new Map<string, unknown>()
  const triedGrants = new Set<string>()
  let device: DeviceKey | undefined
  let announcing: string | undefined
  let version = 0
  let markedAt = 0
  let cached: { catalog: Catalog; self: string; version: number; view: LibraryView } | undefined
  let jobs = Promise.resolve()
  let scheduled = false
  let disposed = false
  let grantTimer: ReturnType<typeof setTimeout> | undefined

  const index = () => options.catalog().library
  const isGroupMember = (groupId: string) => !!options.catalog().groups.get(groupId)?.members.includes(options.selfId())

  async function currentDevice() {
    const identity = options.identity
    if (device?.did !== identity.did) {
      device = await deviceKey(identity)
      triedGrants.clear()
    }
    return device
  }

  /** Opens whatever the keys on this device allow. Runs one at a time. */
  async function open() {
    const own = await currentDevice()
    const library = index()
    if (!library || disposed) return
    for (const grant of library.grants) {
      if (triedGrants.has(grant.signature)) continue
      triedGrants.add(grant.signature)
      if (keys.has(keyName(grant.groupId, grant.keyId))) continue
      const key = await unwrapGroupKey(grant, own)
      if (key) keys.set(keyName(key.groupId, key.keyId), key)
    }
    let changed = false
    const records: Sealable[] = [...library.threads.values(), ...[...library.replies.values()].flat().map(reply => reply.record), ...library.skills.values()]
    for (const record of records) {
      if (!record.sealed || opened.has(record.signature)) continue
      const key = keys.get(keyName(record.sealed.groupId, record.sealed.keyId))
      if (!key) continue
      let body: unknown = null
      try {
        const value = await openBody(key, contextOf(record), record.sealed)
        if (validFor(record, value)) body = value
      } catch { /* Damaged, or sealed for something else. */ }
      opened.set(record.signature, body)
      changed = true
    }
    if (changed && !disposed) { version++; options.changed() }
  }
  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = jobs.then(job)
    jobs = result.then(() => {}, () => {})
    return result
  }

  async function sign(payload: LibraryPayload, author: string, check: () => void) {
    const wire = await makeWire(options.identity, payload)
    options.requireSamePerson(wire, author)
    check()
    options.publish(wire)
  }

  /** Lets the viewer's groups encrypt for this device. People outside any group publish nothing. */
  async function announceDevice() {
    const self = options.selfId()
    const catalog = options.catalog()
    if (!catalog.roles.get(self) || ![...catalog.groups.values()].some(group => group.members.includes(self))) return
    const own = await currentDevice()
    const name = `${self} ${own.did}`
    if (index()?.devices.get(self)?.get(own.did) === own.key || announcing === name) return
    announcing = name
    try {
      await sign({ type: 'gdmw:library-key', key: own.key, updatedAt: Date.now() }, self, () => { options.requireMember() })
    } finally { announcing = undefined }
  }

  const memberDevices = (groupId: string) => {
    const catalog = options.catalog()
    return (catalog.groups.get(groupId)?.members ?? []).flatMap(did => [...catalog.library?.devices.get(did) ?? []].map(([leaf, key]) => ({ did: leaf, key })))
  }
  /** Current members' grants decide who still needs a key: anyone else could claim to have delivered it. */
  function missingDevices(groupId: string, keyId: string) {
    const members = options.catalog().groups.get(groupId)?.members ?? []
    const reached = new Set((index()?.grants ?? []).filter(grant => grant.groupId === groupId && grant.keyId === keyId && members.includes(personId(grant)))
      .flatMap(grant => grant.wraps.map(wrap => wrap.to)))
    return memberDevices(groupId).filter(({ did }) => !reached.has(did))
  }
  /** Everyone who ever got or gave the key, whoever signed the grant, must still be a member. */
  function usableKeys(groupId: string) {
    const members = options.catalog().groups.get(groupId)?.members ?? []
    const devices = new Set(memberDevices(groupId).map(({ did }) => did))
    const candidates = new Map<string, { at: number; clean: boolean }>()
    for (const grant of index()?.grants ?? []) {
      if (grant.groupId !== groupId) continue
      const entry = candidates.get(grant.keyId) ?? { at: 0, clean: true }
      entry.at = Math.max(entry.at, grant.createdAt)
      entry.clean &&= members.includes(personId(grant)) && grant.wraps.every(wrap => devices.has(wrap.to))
      candidates.set(grant.keyId, entry)
    }
    return [...candidates].filter(([keyId, entry]) => entry.clean && keys.has(keyName(groupId, keyId)))
      .sort(([a, x], [b, y]) => y.at - x.at || (a < b ? -1 : 1)).map(([keyId]) => keys.get(keyName(groupId, keyId))!)
  }
  async function grant(key: GroupKey, devices: { did: string; key: string }[], author: string) {
    for (let start = 0; start < devices.length; start += LIMITS.grantWraps) {
      const wrapped = await wrapGroupKey(key, devices.slice(start, start + LIMITS.grantWraps))
      if (!wrapped.wraps.length) continue
      await sign({ type: 'gdmw:library-grant', groupId: key.groupId, keyId: key.keyId, ...wrapped, createdAt: Date.now() }, author, () => {
        if (options.requireMember() !== author || !isGroupMember(key.groupId)) throw new Error(NEEDS_GROUP)
      })
    }
  }
  /** A key for a new post: never one that a former member has held. */
  async function keyFor(groupId: string, author: string): Promise<GroupKey> {
    await announceDevice()
    await open()
    let key: GroupKey | undefined = usableKeys(groupId)[0]
    if (!key) {
      key = await createGroupKey(groupId)
      keys.set(keyName(groupId, key.keyId), key)
    }
    await grant(key, missingDevices(groupId, key.keyId), author)
    return key
  }

  /** Newcomers read earlier posts once any member who has the keys is online. */
  function scheduleGrants() {
    if (grantTimer !== undefined || disposed) return
    const pending = () => [...keys.values()].filter(key => isGroupMember(key.groupId) && missingDevices(key.groupId, key.keyId).length)
    if (!pending().length) return
    const [min, max] = GRANT_DELAY_MS
    grantTimer = setTimeout(() => {
      grantTimer = undefined
      void enqueue(async () => {
        for (const key of pending()) {
          const devices = missingDevices(key.groupId, key.keyId)
          if (devices.length) await grant(key, devices, options.requireMember())
        }
      }).catch(error => console.warn('library keys', error))
    }, min + Math.random() * (max - min))
  }
  function refresh() {
    if (scheduled || disposed) return
    scheduled = true
    void options.ready.then(() => enqueue(async () => {
      scheduled = false
      if (disposed) return
      await open()
      await announceDevice()
      scheduleGrants()
    })).catch(error => { scheduled = false; console.warn('library', error) })
  }

  const body = <T>(record: Sealable) => (record.sealed ? opened.get(record.signature) ?? undefined : record.body) as T | undefined
  function view(): LibraryView {
    const catalog = options.catalog()
    const self = options.selfId()
    if (cached?.catalog !== catalog || cached.self !== self || cached.version !== version) {
      cached = { catalog, self, version, view: catalog.library
        ? viewLibrary(catalog.library, catalog, self, { thread: body, reply: body, skill: body }) : { threads: [], skills: [], waiting: new Map() } }
    }
    return cached.view
  }

  /** Signs a public body, or seals it for the group first. */
  async function publishBody(payload: Unscoped<LibraryThread | LibraryReply | LibrarySkill>, content: ThreadBody | ReplyBody | SkillBody,
    groupId: string | undefined, author: string, check: () => void) {
    const guard = () => {
      if (options.requireMember() !== author) throw new Error('投稿には承認が必要です。')
      if (groupId !== undefined && !isGroupMember(groupId)) throw new Error(NEEDS_GROUP)
      check()
    }
    guard()
    if (groupId === undefined) return sign({ ...payload, body: content } as LibraryPayload, author, guard)
    return enqueue(async () => {
      const key = await keyFor(groupId, author)
      guard()
      const sealed = await sealBody(key, contextOf({ ...payload, fromId: options.identity.did } as Sealable), content)
      await sign({ ...payload, sealed } as LibraryPayload, author, guard)
      await open()
    })
  }
  const findThread = (id: string) => {
    const thread = view().threads.find(entry => entry.id === id)
    if (!thread) throw new Error(MISSING_THREAD)
    return thread
  }
  const findSkill = (id: string) => {
    const skill = view().skills.find(entry => entry.id === id)
    if (!skill) throw new Error(MISSING_SKILL)
    return skill
  }

  return {
    refresh, view,
    async createThread({ groupId, agent, ...fields }: NewThread): Promise<string> {
      await options.ready
      const author = options.requireMember()
      const content: ThreadBody = { kind: fields.kind, title: fields.title.trim(), text: fields.text.trim(),
        ...(fields.projectId !== undefined && { projectId: fields.projectId }), ...(agent && { agent: true as const }) }
      if (!validThreadBody(content)) throw new Error(INVALID)
      const threadId = crypto.randomUUID()
      await publishBody({ type: 'gdmw:library-thread', threadId, createdAt: Date.now() }, content, groupId, author, () => {
        if (content.projectId !== undefined && !options.catalog().projects.has(content.projectId)) throw new Error(INVALID)
      })
      return threadId
    },
    /** Goes to the same readers as the thread. `>>n` is bound to the reply that has this number now. */
    async reply(threadId: string, { text, agent }: NewReply): Promise<string> {
      await options.ready
      const author = options.requireMember()
      const thread = findThread(threadId)
      text = text.trim()
      const numbers = [...new Set([...text.matchAll(/>>(\d{1,6})/g)].map(match => Number(match[1])))]
      const refs = numbers.flatMap(n => {
        const id = n === 1 ? thread.id : thread.replies[n - 2]?.id
        return id === undefined ? [] : [{ n, id }]
      }).slice(0, LIMITS.replyRefs)
      const content: ReplyBody = { text, ...(refs.length && { refs }), ...(agent && { agent: true as const }) }
      if (!validReplyBody(content)) throw new Error(INVALID)
      const replyId = crypto.randomUUID()
      // Follow the replies already seen even if this device's clock is behind.
      const createdAt = Math.max(Date.now(), (thread.replies.at(-1)?.createdAt ?? thread.createdAt) + 1)
      await publishBody({ type: 'gdmw:library-reply', threadId, replyId, createdAt }, content, thread.groupId, author, () => { findThread(threadId) })
      return replyId
    },
    async remove(item: LibraryItem, id: string) {
      await options.ready
      const actor = options.requireMember()
      const target = () => {
        const current = view()
        const found = item === 'thread' ? current.threads.find(entry => entry.id === id) : item === 'skill' ? current.skills.find(entry => entry.id === id)
          : current.threads.flatMap(thread => thread.replies).find(entry => entry.id === id && !entry.deleted)
        if (!found || options.requireMember() !== actor || found.author !== actor && options.catalog().roles.get(actor) !== 'admin') throw new Error(CANNOT_DELETE)
        return found
      }
      await sign({ type: 'gdmw:library-delete', item, id, author: target().author, deletedAt: Date.now() }, actor, target)
    },
    async setMark(mark: LibraryMarkName, id: string, active: boolean) {
      await options.ready
      const actor = options.requireMember()
      const check = () => {
        const { groupId } = mark === 'download' ? findSkill(id) : findThread(id)
        const catalog = options.catalog()
        if (options.requireMember() !== actor || mark === 'pin' && catalog.roles.get(actor) !== 'admin'
          && (groupId === undefined || catalog.groups.get(groupId)?.owner !== actor)) throw new Error('管理者権限が必要です。')
      }
      check()
      // Marks are last-write-wins by time; two quick clicks always differ by the monotonic stamp.
      markedAt = Math.max(Date.now(), markedAt + 1)
      await sign({ type: 'gdmw:library-mark', mark, id, active, updatedAt: markedAt }, actor, check)
    },
    /** Publishes a ZIP. The same author adding the same name to the same readers makes a new version. */
    async addSkill(zip: Uint8Array, { projectId, threadId, groupId }: NewSkill): Promise<{ id: string; name: string; version: string }> {
      await options.ready
      const author = options.requireMember()
      const packed = await packSkill(zip)
      const check = () => {
        const source = threadId === undefined ? undefined : findThread(threadId)
        if (source?.groupId !== undefined && source.groupId !== groupId) throw new Error('グループ限定の記事から作った Skill は、同じグループだけに公開できます。')
        if (projectId !== undefined && !options.catalog().projects.has(projectId)) throw new Error(INVALID)
      }
      check()
      if (groupId !== undefined && !isGroupMember(groupId)) throw new Error(NEEDS_GROUP)
      const previous = view().skills.find(skill => skill.author === author && skill.name === packed.name && skill.groupId === groupId)
      const record = previous && index()?.skills.get(previous.id)
      const next = nextVersion(previous?.version, packed.version)
      const { stored, key } = await packFile(packed.bytes, groupId !== undefined)
      const file = await pinBlob(SKILL_BLOB_NAME, stored)
      const updatedAt = Math.max(Date.now(), (record?.updatedAt ?? 0) + 1)
      const skillId = record?.skillId ?? crypto.randomUUID()
      const content: SkillBody = { name: packed.name, description: packed.description, version: next, sha256: await sha256(packed.bytes), size: packed.bytes.length,
        ...(projectId !== undefined && { projectId }), ...(threadId !== undefined && { threadId }), ...(key !== undefined && { key }) }
      await publishBody({ type: 'gdmw:library-skill', skillId, file, createdAt: record?.createdAt ?? updatedAt, updatedAt, rev: (record?.rev ?? 0) + 1 },
        content, groupId, author, () => {
          check()
          if (record && index()?.skills.get(skillId)?.signature !== record.signature) throw new Error('Skill が更新されました。もう一度お試しください。')
        })
      return { id: skillId, name: packed.name, version: next }
    },
    /** The verified ZIP of the latest version. */
    async readSkill(id: string): Promise<{ fileName: string; bytes: Uint8Array }> {
      const skill = findSkill(id)
      const record = index()!.skills.get(id)!
      const content = body<SkillBody>(record)!
      const bytes = await unpackFile(await getImageBlob(record.file), content.key)
      if (bytes.length !== content.size || await sha256(bytes) !== content.sha256) throw new Error('Skill のファイルを確認できませんでした。')
      return { fileName: skillFileName(skill), bytes }
    },
    /** Counts each approved person once per skill. */
    async countDownload(id: string) {
      const self = options.selfId()
      if (options.catalog().roles.get(self) && !index()?.downloads.get(id)?.has(self)) await this.setMark('download', id, true)
    },
    canPin(groupId?: string) {
      const self = options.selfId()
      const catalog = options.catalog()
      return catalog.roles.get(self) === 'admin' || groupId !== undefined && !!catalog.roles.get(self) && catalog.groups.get(groupId)?.owner === self
    },
    dispose() { disposed = true; clearTimeout(grantTimer) },
  }
}
export type LibraryRuntime = ReturnType<typeof createLibraryRuntime>

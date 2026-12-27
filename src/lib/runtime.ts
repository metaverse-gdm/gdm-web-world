import { ROOT_ADMIN_DIDS } from '../config'
import { ensureDidIdentity, ensureSharedDidIdentity } from '../crypto/didIdentity'
import type { DidIdentity } from '../crypto/didIdentity'
import { policyTime } from './authz'
import { createRecordStore, deriveCatalog, projectGroup, projectReactions, reactionOrder } from './catalogStore'
import { createLocalPerson } from './didPairing'
import { DAY_MS } from './delegation'
import { MAX_PROJECT_REACTIONS, validEmoji } from './emoji'
import { getProfile } from './identity/gdmBackend'
import { createProfileRuntime } from './identity/profileRuntime'
import { createSharedAvatars } from './identity/sharedAvatars'
import { createAvatarRuntime } from './identity/avatarRuntime'
import type { ProfilePatch } from './identity/types'
import { catalogReplica, createIdentityRecovery, localNodeId, opfsReplica } from './mistClient'
import { LocalSaveError } from './localSaveError'
import { attachMirror, attachReplicaMirror } from './mirror'
import { createNetwork } from './network'
import type { NetworkView } from './network'
import { createLocalPreferences } from './localPreferences'
import { createLibraryAgent } from './library/agent'
import { createLibraryLocal } from './library/local'
import { createLibraryRuntime } from './library/runtime'
import { sealImages, unsealImages } from './sealedImages'
import { createMcpController } from './mcp/provider'
import { createPresenceRuntime } from './presenceRuntime'
import { createRequestStore, pendingRequests } from './requests'
import { utcDay, utcDayStart } from './statsDays'
import { createStatsPublisher } from './statsPublisher'
import { createStatsStore, parseStatsSnapshot, STATS_KEY } from './statsStore'
import { createCatalogAdapter } from './vault/catalogAdapter'
import { createCatalogImages } from './vault/catalogImages'
import { createSharedVault } from './vault/controllers'
import { createPersonalVault } from './vault/personalVault'
import { bounded, isCatalog, LIMITS, makeWire, MEMBERS_SCOPE, personId, REQUEST_INTERVAL_MS, validGroupFields, validProjectFields, validStatusFields, validStandInFields, validStandInText, validVisibility } from './wires'
import { NOTE_COOLDOWN_MS } from './standin/standinNotes'
import type {
  CatalogRecord, GroupFields, ProjectFields, ProjectRecord, ReactionRecord, RequestRecord, Role, SealedProjectRecord, SealedReviewRecord, StatsMetric, StatsRecord,
  StatusFields, StandInFields, VerifiedRecord,
} from './wires'

const transientIdentity = new Map<string, string>()
const identityStorage = {
  getItem(key: string) { try { return transientIdentity.get(key) ?? localStorage.getItem(key) } catch { return null } },
  setItem(key: string, value: string) {
    try {
      localStorage.setItem(key, value)
      transientIdentity.delete(key)
    } catch { transientIdentity.set(key, value) }
  },
}

export async function createRuntime() {
  return startRuntime(await ensureDidIdentity(identityStorage))
}

function startRuntime(identity: DidIdentity) {
  const store = createRecordStore<CatalogRecord>()
  const requests = createRequestStore()
  const stats = createStatsStore()
  const preferences = createLocalPreferences()
  const mirror = attachMirror(store, catalogReplica)
  const statsMirror = attachReplicaMirror(stats, opfsReplica(STATS_KEY), {
    key: STATS_KEY, parse: parseStatsSnapshot, cacheEpoch: () => utcDay(Date.now()),
  })
  const listeners = new Set<() => void>()
  let networkView: NetworkView = { status: 'joining', peers: 0 }
  let catalog = deriveCatalog(store.get(), ROOT_ADMIN_DIDS, Date.now())
  let nextPolicy = Infinity
  let policyTimer: ReturnType<typeof setTimeout> | undefined
  let disposed = false

  const emit = () => { for (const cb of listeners) cb() }
  const avatars = createSharedAvatars(did => !!catalog.roles.get(did) && !!catalog.roles.get(localPerson.get().id), updateCatalog)
  let catalogReady = false
  // Found after the first restore has usually begun, so run another one that can upload them.
  const images = createCatalogImages({ catalog: () => current(), foundUploads: () => { void sharedVault.panel.restoreNow() } })
  const localPerson = createLocalPerson(identity.did, () => {
    profiles.identityChanged()
    presence.refresh()
    updateCatalog()
  })
  const profiles = createProfileRuntime({ get identity() { return identity }, self: localPerson.get, catalog: () => current(),
    legacyReady: mirror.ready, preferredName: () => preferences.get().displayName?.value,
    publishLegacy: wire => publish(wire), sendProfile: raw => network.sendProfile(null, raw), changed: updateCatalog })
  function updateCatalog() {
    const now = Date.now()
    const records = store.get()
    catalog = deriveCatalog(records, ROOT_ADMIN_DIDS, now, profiles.bodies(), undefined, { ...library.reader, self: localPerson.get().id })
    if (catalogReady) avatars.prune()
    const bodies = avatars.bodies()
    const self = localPerson.get().id, model = avatarSharing.own()
    if (model && catalog.roles.get(self)) bodies.set(self, { vrmRef: model.vrmRef, vrmChecksum: model.sha256,
      attested: model.verdict !== 'redistributable', standinVrm: model.standin })
    catalog.sharedAvatars = bodies
    if (catalogReady) images.update(catalog)
    nextPolicy = Infinity
    for (const record of records) {
      if (record.type !== 'gdmw:approval' && record.type !== 'gdmw:revocation') continue
      const at = policyTime(record)
      if (at > now) nextPolicy = Math.min(nextPolicy, at)
      if (record.type === 'gdmw:approval' && record.expiresAt !== undefined && record.expiresAt > now) {
        nextPolicy = Math.min(nextPolicy, record.expiresAt)
      }
    }
    clearTimeout(policyTimer)
    if (Number.isFinite(nextPolicy)) policyTimer = setTimeout(updateCatalog, Math.min(nextPolicy - now, 2_147_483_647))
    profiles.bootstrap()
    presence.refresh()
    avatarSharing.refresh()
    library.refresh()
    emit()
  }
  const current = () => {
    if (Date.now() >= nextPolicy) updateCatalog()
    return catalog
  }
  const isAdmin = (did: string) => current().roles.get(did) === 'admin'
  const offCatalog = store.subscribe(updateCatalog)
  const offRequests = requests.subscribe(emit)
  const offPreferences = preferences.subscribe(emit)
  const offStats = stats.subscribe(emit)
  let statsRollover: ReturnType<typeof setTimeout>
  function scheduleStatsRollover() {
    const now = Date.now()
    statsRollover = setTimeout(() => {
      stats.prune()
      void statsMirror.refresh()
      emit()
      scheduleStatsRollover()
    }, utcDayStart(now) + DAY_MS - now)
  }
  scheduleStatsRollover()
  function receive(records: readonly VerifiedRecord[], live: boolean) {
    const catalogRecords: CatalogRecord[] = []
    const requestRecords: RequestRecord[] = []
    const statRecords: StatsRecord[] = []
    for (const record of records) {
      if (isCatalog(record)) catalogRecords.push(record)
      else if (record.type === 'gdmw:stats') statRecords.push(record)
      else requestRecords.push(record)
    }
    store.merge(catalogRecords)
    requests.merge(requestRecords, live)
    if (statRecords.length) stats.merge(statRecords)
  }

  let previouslyWriter = false
  const network = createNetwork({
    get identity() { return identity },
    snapshot: () => [...store.get(), ...requests.get(), ...stats.get()],
    has: key => store.has(key) || stats.has(key) || requests.get().some(record => record.signature === key),
    receive,
    receiveConfig: wire => sharedVault.receive(wire),
    broadcastConfig: to => sharedVault.announce(to),
    receivePresence: (from, wire) => presence.receive(from, wire),
    announcePresence: to => presence.announce(to),
    peerDisconnected: from => { avatarSharing.disconnect(from); avatars.disconnect(from); presence.disconnect(from) },
    profileSnapshot: profiles.snapshot,
    receiveProfile: raw => { void profiles.receive(raw) },
    receiveAvatar: (raw, room, from, self) => {
      const eligible = () => network.isPeer(from) && !!current().roles.get(localPerson.get().id)
      if (eligible()) void avatars.receive(raw, room, from, self, eligible)
    },
    receiveAvatarRights: (from, wire) => {
      if (!current().roles.get(localPerson.get().id)) return
      avatarSharing.identify(from, wire)
      avatars.receiveRights(from, wire)
    },
    announceAvatar: peer => avatarSharing.announce(peer),
    changed(view) {
      const peerAvailable = view.status === 'joined' && view.peers > 0
      networkView = view
      identityRecovery.setPeerAvailable(peerAvailable)
      profiles.setPeerAvailable(peerAvailable)
      presence.refresh()
      const writer = network.isWriter()
      if (writer && !previouslyWriter && store.get().length) sharedVault.panel.changed()
      previouslyWriter = writer
      emit()
    },
  })
  const vaultAdapter = createCatalogAdapter(store, mirror.ready, profiles, images.parts)
  const openSharedVault = () => createSharedVault({
    identity, adapter: vaultAdapter,
    isWriter: () => (network.isWriter() || images.hasUploads()) && store.get().length > 0,
    isAdmin,
    selfId: () => localPerson.get().id,
    send: network.send,
  })
  let sharedVault = openSharedVault()
  const identityRecovery = createIdentityRecovery(async (backend, signal) => {
    const shared = await ensureSharedDidIdentity({ backend, storage: identityStorage, signal })
    if (signal.aborted || shared.did === identity.did && shared.privateKeyPkcs8 === identity.privateKeyPkcs8) return
    const leafChanged = shared.did !== identity.did
    identity = shared
    if (leafChanged) {
      // The vault SDK captures the leaf DID for new configurations.
      sharedVault.dispose()
      sharedVault = openSharedVault()
    }
    localPerson.setLeaf(shared.did)
  })
  const presence = createPresenceRuntime({ get identity() { return identity }, selfId: () => localPerson.get().id,
    isMember: did => !!current().roles.get(did), joined: () => networkView.status === 'joined',
    send: network.send, changed: emit })
  const avatarSharing = createAvatarRuntime({ get identity() { return identity }, self: localPerson.get, nodeId: () => localNodeId(),
    approved: did => !!current().roles.get(did), blocks: () => current().avatarBlocks,
    peers: () => networkView.status === 'joined' ? network.avatarPeers() : [],
    sendRights: network.send, sendAvatar: network.sendProfile, changed: updateCatalog })
  // What is only this person's goes to a vault with its own private code, never to the catalog's.
  const personalVault = createPersonalVault({
    preferences, changed: updateCatalog,
    records: {
      get: () => [...requests.get(), ...stats.get().filter(record => personId(record) === localPerson.get().id)],
      merge: records => receive(records, false),
      subscribe(callback) {
        const off = [requests.subscribe(callback), stats.subscribe(callback)]
        return () => { for (const stop of off) stop() }
      },
    },
  })
  const publish = (...wires: VerifiedRecord[]) => {
    receive(wires, false)
    for (const wire of wires) network.send(null, wire)
  }
  const statsPublisher = createStatsPublisher({ get identity() { return identity }, selfId: () => localPerson.get().id,
    store: stats, ready: statsMirror.ready, publish })
  async function saveDisplayName(value: string) {
    const name = value.trim()
    if (!bounded(name, LIMITS.displayName, true)) throw new Error('入力内容を確認してください。')
    const did = localPerson.get().id
    if (name !== preferences.get().displayName?.value) preferences.setName(name)
    if (name) await profiles.write(did, { displayName: name })
  }
  async function saveProfile(value: ProfilePatch) {
    const name = value.displayName?.trim()
    const bio = value.bio?.trim()
    if (name === '') throw new Error('入力内容を確認してください。')
    const did = requireMember()
    await profiles.write(did, { ...value, displayName: name, bio })
    if (!disposed && localPerson.get().id === did && current().roles.get(did) && bounded(name, LIMITS.displayName)
      && name !== preferences.get().displayName?.value) preferences.setName(name)
  }
  profiles.bootstrap()
  const library = createLibraryRuntime({ get identity() { return identity }, selfId: () => localPerson.get().id, catalog: () => current(),
    ready: mirror.ready, requireMember: () => requireMember(), requireSamePerson, publish: wire => publish(wire), changed: emit, worksOpened: updateCatalog })
  const libraryLocal = createLibraryLocal(emit)
  const libraryAgent = createLibraryAgent({ library, catalog: () => current(), selfId: () => localPerson.get().id,
    learned: libraryLocal.learned, changed: emit })
  const mcp = createMcpController(preferences, current, emit, { selfId: () => localPerson.get().id, saveProject }, libraryAgent)
  const requireAdmin = () => {
    const id = localPerson.get().id
    if (!isAdmin(id)) throw new Error('管理者権限が必要です。')
    return id
  }
  const requireMember = () => {
    const id = localPerson.get().id
    if (!current().roles.get(id)) throw new Error('投稿には承認が必要です。')
    return id
  }
  function requireSamePerson(wire: VerifiedRecord, id: string) {
    if (localPerson.get().id !== id || wire.fromId !== identity.did || personId(wire) !== id) {
      throw new Error('ユーザー情報が変わりました。確認してからもう一度お試しください。')
    }
  }
  function canLeaveStandinNote(subject: string) {
    const author = localPerson.get().id
    const view = current()
    return author !== subject && !!view.roles.get(author) && !!view.roles.get(subject)
      && !!view.standins.get(subject)?.enabled && !presence.get(subject)
      && !store.get().some(record => record.type === 'gdmw:standin-note'
        && personId(record) === author && record.subject === subject && Date.now() - record.createdAt < NOTE_COOLDOWN_MS)
  }
  async function saveProject(fields: ProjectFields, id?: string, beforePublish?: () => void) {
    const check = () => {
      const author = requireMember()
      const previous = id ? current().projects.get(id) : undefined
      if (id && (!previous || personId(previous) !== author)) throw new Error('このプロジェクトを編集できません。')
      return previous
    }
    const author = localPerson.get().id
    const previous = check()
    if (!validProjectFields(fields)) throw new Error('入力内容を確認してください。URL は http:// または https:// で入力してください。')
    if (fields.groupId !== undefined && !current().groups.get(fields.groupId)?.members.includes(author)) {
      throw new Error('参加しているグループを選んでください。')
    }
    const { visibility, ...content } = fields
    if (visibility !== undefined && !validVisibility(visibility)) throw new Error('入力内容を確認してください。')
    if (visibility === 'group' && content.groupId === undefined) throw new Error('参加しているグループを選んでください。')
    const projectId = id ?? crypto.randomUUID()
    if (visibility) {
      const { files, keys, fields: sealed } = await sealImages(content, previous && library.imageKeysOf(previous))
      const now = Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1)
      // Take back the public version first, so that clients unaware of sealed works stop listing it.
      const withdrawal = previous && !previous.visibility
        ? await makeWire(identity, { type: 'gdmw:project-delete', projectId, deletedAt: now }) : undefined
      if (withdrawal) requireSamePerson(withdrawal, author)
      const updatedAt = withdrawal ? now + 1 : now
      await library.publishSealed<SealedProjectRecord>({ type: 'gdmw:project-sealed', projectId, updatedAt, createdAt: previous?.createdAt ?? updatedAt,
        rev: (previous?.rev ?? 0) + 1, ...(files.length && { files }) }, { fields: sealed, ...(files.length && { keys }) },
      visibility === 'group' ? content.groupId! : MEMBERS_SCOPE, author, () => { check() }, wire => {
        beforePublish?.()
        publish(...(withdrawal ? [withdrawal] : []), wire)
      })
      return projectId
    }
    const readable = await unsealImages(content)
    const updatedAt = Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1)
    const wire = await makeWire(identity, {
      ...readable, type: 'gdmw:project-upsert', projectId,
      updatedAt, createdAt: previous?.createdAt ?? updatedAt, rev: (previous?.rev ?? 0) + 1,
    })
    requireSamePerson(wire, author)
    check()
    beforePublish?.()
    publish(wire)
    return projectId
  }
  // A pending browser-storage read must not block startup or live catalog sync.
  void mirror.ready.then(() => {
    if (disposed) return
    catalogReady = true
    avatars.prune(true)
    updateCatalog()
  })
  identityRecovery.start()
  network.start()
  return {
    get identity() { return identity },
    get scopeVault() { return sharedVault.panel },
    personalVault,
    preferences, mcp,
    library, libraryLocal, libraryAgent,
    vrm: { own: avatarSharing.own, save: avatarSharing.save, remove: avatarSharing.remove, standin: avatarSharing.standin },
    async blockAvatar(target: { sha256: string } | { cid: string }, reason?: string) {
      const admin = requireAdmin()
      const wire = await makeWire(identity, { type: 'gdmw:avatar-block', ...target, reason, blockedAt: Date.now() })
      requireSamePerson(wire, admin)
      requireAdmin()
      publish(wire)
    },
    getSelf: localPerson.get,
    refreshDelegation: localPerson.refresh,
    getCatalog: current,
    getProjectReactions: (projectId: string) => projectReactions(current(), projectId, localPerson.get().id),
    getNetwork: () => networkView,
    retryConnection: network.retry,
    getPresence: presence.get,
    onlineMembers: presence.onlineMembers,
    presence: { setPlaying: presence.setPlaying, startDeveloping: presence.startDeveloping },
    trackProject(projectId: string, metric: StatsMetric) {
      const project = current().projects.get(projectId)
      if (project) statsPublisher.track(projectId, personId(project), metric)
    },
    getProjectStats(projectId: string) {
      const project = current().projects.get(projectId)
      if (!project) return
      const self = localPerson.get().id
      const author = personId(project)
      if (self === author || isAdmin(self)) return stats.summary(projectId, author)
    },
    displayNameFor(did: string) {
      const view = current()
      if (view.roles.get(did)) return getProfile(did, view)?.displayName ?? requests.latest(did)?.displayName.trim()
    },
    groupFor: (project: ProjectRecord) => projectGroup(current(), project),
    /** The signed self-introduction of a current member, if any. */
    bioFor(did: string) {
      return getProfile(did, current())?.bio
    },
    avatarFor(did: string) {
      return getProfile(did, current())?.imageCid
    },
    linksFor(did: string) {
      return getProfile(did, current())?.links
    },
    saveDisplayName,
    saveProfile,
    getRequests: () => isAdmin(localPerson.get().id) ? pendingRequests(requests.get(), store.get(), current().roles) : [],
    hasPendingApprovalRequest: () => {
      const self = localPerson.get().id
      return pendingRequests(requests.get(), store.get(), current().roles).some(request => personId(request) === self)
    },
    getKnownLeaves() {
      const leaves = new Map<string, Set<string>>()
      const roles = current().roles
      function add(person: string, leaf: string) {
        if (person === leaf || !roles.get(person)) return
        const known = leaves.get(person) ?? new Set<string>()
        known.add(leaf)
        leaves.set(person, known)
      }
      for (const wire of store.get()) add(personId(wire), wire.fromId)
      for (const wire of requests.get()) add(personId(wire), wire.fromId)
      add(localPerson.get().id, identity.did)
      return leaves
    },
    subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb) } },

    saveProject,
    async setReaction(projectId: string, emoji: string, active: boolean) {
      if (!validEmoji(emoji)) throw new Error('入力内容を確認してください。')
      await mirror.ready
      const author = requireMember()
      for (;;) {
        const check = () => {
          if (requireMember() !== author || !current().projects.has(projectId)) throw new Error('投稿には承認が必要です。')
          const own = current().reactions.get(projectId)?.byAuthor.get(author)
          if (active && !own?.get(emoji)?.active && [...(own?.values() ?? [])].filter(record => record.active).length >= MAX_PROJECT_REACTIONS) {
            throw new Error('リアクションの上限に達しました。')
          }
          // Include over-cap history in the timestamp check as well.
          let latest: ReactionRecord | undefined
          for (const record of store.get()) {
            if (record.type === 'gdmw:reaction' && record.projectId === projectId && record.emoji === emoji
              && personId(record) === author && (!latest || reactionOrder(record, latest) > 0)) latest = record
          }
          return latest
        }
        const previous = check()
        const wire = await makeWire(identity, {
          type: 'gdmw:reaction', projectId, emoji, active, updatedAt: Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1),
        })
        requireSamePerson(wire, author)
        if (check()?.signature !== previous?.signature) continue
        publish(wire)
        if (!await mirror.saved()) throw new LocalSaveError()
        return
      }
    },
    /** Stores what is already published; signs and sends nothing. */
    async retryLocalSave() {
      if (!await mirror.save()) throw new LocalSaveError()
    },
    /** Signs the member's own status; empty fields clear it. Callers normalize text (see lib/status). */
    async setStatus(fields: StatusFields) {
      await mirror.ready
      const author = requireMember()
      for (;;) {
        const check = () => {
          if (requireMember() !== author) throw new Error('投稿には承認が必要です。')
          return current().statuses.get(author)
        }
        const previous = check()
        const setAt = Math.max(Date.now(), (previous?.setAt ?? 0) + 1)
        const value: StatusFields = {
          ...(fields.preset !== undefined && { preset: fields.preset }),
          ...(fields.text !== undefined && { text: fields.text }),
          ...(fields.expiresAt !== undefined && (fields.preset !== undefined || fields.text !== undefined) && { expiresAt: fields.expiresAt }),
        }
        if (!validStatusFields(value, setAt)) throw new Error('入力内容を確認してください。')
        const wire = await makeWire(identity, { ...value, type: 'gdmw:status', setAt })
        requireSamePerson(wire, author)
        if (check()?.signature !== previous?.signature) continue
        publish(wire)
        return
      }
    },
    /** Signs the member's own opt-in stand-in settings. */
    async setStandin(fields: StandInFields) {
      await mirror.ready
      const author = requireMember()
      const value: StandInFields = {
        enabled: fields.enabled, sources: { ...fields.sources },
        ...(fields.persona !== undefined && { persona: fields.persona }),
        ...(fields.pack !== undefined && { pack: [...fields.pack] }),
      }
      if (!validStandInFields(value)) throw new Error('入力内容を確認してください。')
      for (;;) {
        const check = () => {
          if (requireMember() !== author) throw new Error('投稿には承認が必要です。')
          return current().standins.get(author)
        }
        const previous = check()
        const updatedAt = Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1)
        const wire = await makeWire(identity, { ...value, type: 'gdmw:standin', updatedAt })
        requireSamePerson(wire, author)
        if (check()?.signature !== previous?.signature) continue
        publish(wire)
        return
      }
    },
    canLeaveStandinNote,
    async leaveStandinNote(subject: string, text: string, projectId?: string) {
      await mirror.ready
      const author = requireMember()
      text = text.trim()
      if (!validStandInText(text, LIMITS.standinNote)) throw new Error('入力内容を確認してください。')
      const check = () => {
        if (requireMember() !== author || !canLeaveStandinNote(subject)) throw new Error('今はメモを残せません。')
        if (projectId !== undefined) {
          const work = current().projects.get(projectId)
          if (!work || personId(work) !== subject) throw new Error('入力内容を確認してください。')
        }
      }
      check()
      const wire = await makeWire(identity, { type: 'gdmw:standin-note', subject, text,
        ...(projectId !== undefined && { projectId }), createdAt: Date.now() })
      requireSamePerson(wire, author)
      check()
      publish(wire)
    },
    async deleteStandinNote(subject: string, noteSignature: string) {
      await mirror.ready
      const author = requireMember()
      const note = store.get().find(record => record.type === 'gdmw:standin-note'
        && record.signature === noteSignature && record.subject === subject && personId(record) === author)
      if (!note || note.type !== 'gdmw:standin-note') throw new Error('このメモを削除できません。')
      const wire = await makeWire(identity, { type: 'gdmw:standin-note-delete', subject, noteSignature,
        deletedAt: Math.max(Date.now(), note.createdAt) })
      requireSamePerson(wire, author)
      if (requireMember() !== author) throw new Error('このメモを削除できません。')
      publish(wire)
    },
    async saveReview(projectId: string, text: string, reviewId?: string) {
      await mirror.ready
      const author = requireMember()
      const check = () => {
        if (requireMember() !== author || !current().projects.has(projectId)) throw new Error('投稿には承認が必要です。')
        const previous = current().reviews.get(projectId)?.find(record => record.reviewId === reviewId && personId(record) === author)
        if (reviewId && !previous) throw new Error('このメッセージを編集できません。')
        return previous
      }
      const previous = check()
      text = text.trim()
      if (!bounded(text, LIMITS.review)) throw new Error('入力内容を確認してください。')
      const updatedAt = Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1)
      const review = { projectId, reviewId: reviewId ?? crypto.randomUUID(), createdAt: previous?.createdAt ?? updatedAt, updatedAt }
      const scope = () => {
        const project = current().projects.get(projectId)
        return project?.visibility === 'members' ? MEMBERS_SCOPE : project?.visibility === 'group' ? project.groupId : undefined
      }
      const target = scope()
      const recheck = () => {
        if (check()?.signature !== previous?.signature) throw new Error('メッセージが更新されました。')
        // A review must never reach more people than the work it is about.
        if (scope() !== target) throw new Error('更新されたプロジェクトを開き直してください。')
      }
      if (target !== undefined) {
        await library.publishSealed<SealedReviewRecord>({ type: 'gdmw:review-sealed', ...review }, { text }, target, author, recheck)
        if (!await mirror.saved()) throw new LocalSaveError(review.reviewId)
        return
      }
      const wire = await makeWire(identity, { type: 'gdmw:review', ...review, text })
      requireSamePerson(wire, author)
      recheck()
      publish(wire)
      if (!await mirror.saved()) throw new LocalSaveError(review.reviewId)
    },
    async deleteReview(projectId: string, reviewId: string, author: string) {
      await mirror.ready
      const actor = requireMember()
      const check = () => {
        if (requireMember() !== actor || (actor !== author && !isAdmin(actor))) throw new Error('このメッセージを削除できません。')
        const previous = current().reviews.get(projectId)?.find(record => record.reviewId === reviewId && personId(record) === author)
        if (!previous) throw new Error('このメッセージを削除できません。')
        return previous
      }
      const previous = check()
      const wire = await makeWire(identity, {
        type: 'gdmw:review-delete', projectId, reviewId, author, deletedAt: Math.max(Date.now(), previous.updatedAt),
      })
      requireSamePerson(wire, actor)
      check()
      publish(wire)
    },
    async deleteProject(projectId: string) {
      const check = () => {
        const author = requireMember()
        const project = current().projects.get(projectId)
        if (!project || !(personId(project) === author || isAdmin(author))) {
          throw new Error('このプロジェクトを削除できません。')
        }
        return project
      }
      const author = localPerson.get().id
      const project = check()
      const wire = await makeWire(identity, {
        type: 'gdmw:project-delete', projectId, deletedAt: Math.max(Date.now(), project.updatedAt),
      })
      requireSamePerson(wire, author)
      if (check().signature !== project.signature) throw new Error('更新されたプロジェクトを開き直してください。')
      publish(wire)
    },
    async saveGroup(fields: GroupFields, id?: string) {
      const check = () => {
        const owner = requireMember()
        const previous = id ? current().groups.get(id) : undefined
        if (id && previous?.owner !== owner) throw new Error('このグループを編集できません。')
        return previous?.record
      }
      const owner = localPerson.get().id
      const previous = check()
      const value: GroupFields = {
        name: fields.name.trim(),
        ...(fields.bio?.trim() ? { bio: fields.bio.trim() } : {}),
        ...(fields.avatarCid !== undefined ? { avatarCid: fields.avatarCid } : {}),
        members: [...new Set(fields.members)].filter(did => did !== owner),
      }
      if (!validGroupFields(value)) throw new Error('入力内容を確認してください。')
      const groupId = id ?? crypto.randomUUID()
      const updatedAt = Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1)
      const wire = await makeWire(identity, {
        ...value, type: 'gdmw:group-upsert', groupId,
        updatedAt, createdAt: previous?.createdAt ?? updatedAt, rev: (previous?.rev ?? 0) + 1,
      })
      requireSamePerson(wire, owner)
      if (check()?.signature !== previous?.signature) throw new Error('更新されたグループを開き直してください。')
      publish(wire)
      return groupId
    },
    async deleteGroup(groupId: string) {
      const check = () => {
        const actor = requireMember()
        const group = current().groups.get(groupId)
        if (!group || !(group.owner === actor || isAdmin(actor))) throw new Error('このグループを削除できません。')
        return group.record
      }
      const actor = localPerson.get().id
      const group = check()
      const wire = await makeWire(identity, {
        type: 'gdmw:group-delete', groupId, deletedAt: Math.max(Date.now(), group.updatedAt),
      })
      requireSamePerson(wire, actor)
      if (check().signature !== group.signature) throw new Error('更新されたグループを開き直してください。')
      publish(wire)
    },
    /** Accept an invitation (`joined`), or decline it or leave. The owner leaves by deleting the group. */
    async setGroupMembership(groupId: string, joined: boolean) {
      const check = () => {
        const member = requireMember()
        const group = current().groups.get(groupId)
        if (!group || group.owner === member
          || !(joined ? [...group.invited, ...group.declined] : [...group.members, ...group.invited]).includes(member)) {
          throw new Error('グループの参加状態を変更できません。')
        }
        return member
      }
      const member = check()
      const previous = store.get().reduce<number>((latest, record) => record.type === 'gdmw:group-membership'
        && record.groupId === groupId && personId(record) === member ? Math.max(latest, record.updatedAt) : latest, 0)
      const wire = await makeWire(identity, {
        type: 'gdmw:group-membership', groupId, joined, updatedAt: Math.max(Date.now(), previous + 1),
      })
      requireSamePerson(wire, member)
      check()
      publish(wire)
    },
    async approve(subject: string, role: Role, requestSignature?: string) {
      const admin = requireAdmin()
      if (ROOT_ADMIN_DIDS.includes(subject)) throw new Error('ルート管理者の権限は構成ファイルで管理します。')
      const wire = await makeWire(identity, { type: 'gdmw:approval', subject, role, issuedAt: Date.now(), requestSignature })
      requireSamePerson(wire, admin)
      requireAdmin()
      publish(wire)
    },
    async revoke(subject: string) {
      const admin = requireAdmin()
      if (ROOT_ADMIN_DIDS.includes(subject)) throw new Error('ルート管理者の権限は構成ファイルで管理します。')
      const wire = await makeWire(identity, { type: 'gdmw:revocation', subject, revokedAt: Date.now() })
      requireSamePerson(wire, admin)
      requireAdmin()
      publish(wire)
    },
    async reject(subject: string, requestSignature: string) {
      const admin = requireAdmin()
      const wire = await makeWire(identity, { type: 'gdmw:request-reject', subject, requestSignature, rejectedAt: Date.now() })
      requireSamePerson(wire, admin)
      requireAdmin()
      publish(wire)
    },
    async requestApproval(displayName: string, message: string) {
      const requester = localPerson.get().id
      const check = () => {
        const now = Date.now()
        if ((requests.latest(requester)?.requestedAt ?? -Infinity) + REQUEST_INTERVAL_MS > now) {
          throw new Error('承認申請を続けて送る場合は、1分ほどお待ちください。')
        }
        return now
      }
      const name = displayName.trim()
      if (!bounded(name, LIMITS.displayName)) throw new Error('入力内容を確認してください。')
      if (current().roles.get(requester)) {
        await saveDisplayName(name)
        return false
      }
      const wire = await makeWire(identity, { type: 'gdmw:approval-request', displayName: name, message, requestedAt: check() })
      requireSamePerson(wire, requester)
      const requested = !current().roles.get(requester)
      if (requested) {
        check()
        publish(wire)
      }
      await saveDisplayName(name)
      return requested
    },
    dispose() {
      disposed = true
      identityRecovery.dispose()
      void mcp.dispose()
      library.dispose()
      libraryLocal.dispose()
      libraryAgent.dispose()
      sharedVault.dispose()
      personalVault.dispose()
      presence.dispose()
      profiles.dispose()
      avatars.dispose()
      avatarSharing.dispose()
      network.dispose()
      mirror.dispose()
      statsPublisher.dispose()
      statsMirror.dispose()
      localPerson.dispose()
      offCatalog(); offRequests(); offPreferences()
      offStats()
      clearTimeout(policyTimer)
      clearTimeout(statsRollover)
    },
  }
}

export type Runtime = Awaited<ReturnType<typeof createRuntime>>

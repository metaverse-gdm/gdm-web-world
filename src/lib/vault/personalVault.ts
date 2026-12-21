import { createVault } from '@tik-choco/mistvault'
import type { VaultAdapter, VaultController } from '@tik-choco/mistvault'
import { parseAvatarRef, SEALED_AVATAR_NAME } from '@tik-choco/mistseed/avatar/core'
import { APP_ID } from '../../config'
import { readLocalVrm, settingKey } from '../identity/vrmSettings'
import { VRM_MAX_BYTES } from '../identity/vrmLicense'
import { addMovedFavorites, movedFavorites } from '../launcher/favoriteMigration'
import { finishOnboarding, homeStore, onboardingDone, parseHomeFolder, parseHomeItem, parseHomeSettings, parseHomeState } from '../launcher/homeStore'
import type { HomeFolder, HomeItem } from '../launcher/homeStore'
import { normalizeUrlKey } from '../launcher/homeUrl'
import { validWorkId } from '../launcher/workId'
import { mergePreferences, parsePreferences, RECENT_EMOJIS_KEY, RECENT_PROJECTS_KEY } from '../localPreferences'
import type { createLocalPreferences, Preferences } from '../localPreferences'
import { isPinnedBlob, pinBlob } from '../mistClient'
import { compareStrings, stableStringify } from '../wireSign'
import { hasOnly, isObject, readRecord, validDate, validDid } from '../wires'
import type { RequestRecord, StatsRecord } from '../wires'
import { createBlobCopies, isBlobCid } from './blobCopies'
import { IMAGE_BLOB_NAMES, isStoredImage } from './catalogImages'
import { createVaultConnection } from './connection'
import { mergeStamped, stampChanges } from './stamped'
import type { StampedMap } from './stamped'

const SYNC_KEY = 'gdm-world:personal-sync:v1'
const VRM_PREFIX = settingKey('')
const ITEM = 'home:item:'
const FOLDER = 'home:folder:'
const FAVORITE = 'favorite:'
const MOVED = 'favorite-moved:'
const VRM = 'vrm:'
/** A sealed avatar adds a header, an IV and an authentication tag to the model. */
const SEALED_VRM_BYTES = VRM_MAX_BYTES + 33

type SignedRecord = RequestRecord | StatsRecord
export type PersonalSnapshot = { v: 1; entries: StampedMap; preferences: Preferences; records: SignedRecord[] }
type PreferencesStore = ReturnType<typeof createLocalPreferences>
type RecordSource = {
  get(): SignedRecord[]
  merge(records: readonly SignedRecord[]): void
  subscribe(callback: () => void): () => void
}

/** Settings that only make sense on one device stay there; MCP must never be switched on from elsewhere. */
function portablePreferences({ displayName, theme, soundEnabled, ambientSize, drafts }: Preferences): Preferences {
  return JSON.parse(JSON.stringify({ v: 1, displayName, theme, soundEnabled, ambientSize, drafts })) as Preferences
}

function readJson(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') } catch { return null }
}

function validVrm(value: unknown) {
  return isObject(value) && hasOnly(value, ['model']) && (value.model === null
    || isObject(value.model) && typeof value.model.vrmRef === 'string' && isBlobCid(parseAvatarRef(value.model.vrmRef)?.cid))
}
function validEntry(key: string, value: unknown) {
  if (key === 'home:settings') return stableStringify(parseHomeSettings(value)) === stableStringify(value)
  if (key === 'home:order' || key === 'home:folders' || key === 'recent:projects' || key === 'recent:emojis') {
    return Array.isArray(value) && value.length <= 10_000 && value.every(id => typeof id === 'string')
  }
  if (key === 'home:onboarding') return value === true
  if (key.startsWith(FOLDER)) return value === null || parseHomeFolder(value)?.id === key.slice(FOLDER.length)
  if (key.startsWith(ITEM)) return value === null || parseHomeItem(value)?.id === key.slice(ITEM.length)
  if (key.startsWith(FAVORITE)) return value === true && validWorkId(key.slice(FAVORITE.length))
  if (key.startsWith(MOVED)) return value === true
  if (key.startsWith(VRM)) return validDid(key.slice(VRM.length)) && validVrm(value)
  return false
}
function parseEntries(value: unknown): StampedMap {
  if (!isObject(value)) throw new Error('Invalid personal entries')
  return Object.fromEntries(Object.entries(value).filter((pair): pair is [string, StampedMap[string]] => {
    const [key, entry] = pair
    return isObject(entry) && validDate(entry.at) && validEntry(key, entry.value)
  }))
}
const compareSigned = (a: SignedRecord, b: SignedRecord) => compareStrings(a.signature, b.signature)

export function parsePersonalSnapshot(value: unknown): PersonalSnapshot {
  if (!isObject(value) || value.v !== 1 || !Array.isArray(value.records)) throw new Error('Invalid personal checkpoint')
  const records = value.records.map(raw => readRecord(raw)).filter((record): record is SignedRecord =>
    record?.type === 'gdmw:approval-request' || record?.type === 'gdmw:request-reject' || record?.type === 'gdmw:stats')
  return { v: 1, entries: parseEntries(value.entries), preferences: portablePreferences(parsePreferences(value.preferences)), records }
}

function homeEntries() {
  const { items, folders, settings } = homeStore.get()
  const entries = new Map<string, { value: unknown; since?: number }>()
  for (const item of items) entries.set(ITEM + item.id, { value: item, since: item.addedAt })
  for (const folder of folders) entries.set(FOLDER + folder.id, { value: folder })
  if (folders.length) entries.set('home:folders', { value: folders.map(folder => folder.id) })
  if (items.length) entries.set('home:order', { value: items.map(item => item.id) })
  // Untouched defaults must not replace settings chosen on another device.
  if (stableStringify(settings) !== stableStringify(parseHomeSettings(undefined))) entries.set('home:settings', { value: settings })
  return entries
}

function vrmEntries() {
  const entries = new Map<string, { value: unknown; since?: number }>()
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index)
    if (!key?.startsWith(VRM_PREFIX)) continue
    const did = key.slice(VRM_PREFIX.length)
    const model = readLocalVrm(did)
    if (validDid(did) && model !== undefined) entries.set(VRM + did, { value: { model }, since: model?.attestedAt })
  }
  return entries
}

/** Only the person holding the vault code can read this. It must never be given to the catalog vault. */
export function createPersonalAdapter({ preferences, records, changed }: {
  preferences: PreferencesStore; records: RecordSource; changed(): void
}): VaultAdapter<PersonalSnapshot> {
  let synced: StampedMap | undefined
  const images = createBlobCopies({ key: 'gdm-world:personal-images:v1', names: IMAGE_BLOB_NAMES, accepts: isStoredImage, keep: pinBlob })
  const models = createBlobCopies({ key: 'gdm-world:personal-models:v1', names: [SEALED_AVATAR_NAME],
    accepts: bytes => bytes.byteLength <= SEALED_VRM_BYTES, timeout: 30_000 })
  const modelCid = (entry: StampedMap[string] | undefined) => {
    const model = isObject(entry?.value) && isObject(entry.value.model) ? entry.value.model : undefined
    return typeof model?.vrmRef === 'string' ? parseAvatarRef(model.vrmRef)?.cid : undefined
  }
  const modelIds = (entries: StampedMap) => Object.entries(entries)
    .flatMap(([key, entry]) => key.startsWith(VRM) ? [modelCid(entry)] : []).filter(isBlobCid)
  const imageIds = ({ drafts }: Preferences) => Object.values(drafts).flatMap(({ value }) => value
    ? [value.thumbnailCid, ...(value.media ?? []).flatMap(item => 'cid' in item ? [item.thumb, item.cid] : [])] : []).filter(isBlobCid)
  const isModel = (id: string) => modelIds(entries()).includes(id)

  function entries(): StampedMap {
    if (!synced) {
      const saved = readJson(SYNC_KEY)
      try { if (saved !== null) synced = parseEntries(saved) } catch { /* Start again from the live data. */ }
    }
    const readable = homeStore.readable()
    const current = new Map([...homeEntries(), ...vrmEntries()])
    if (onboardingDone()) current.set('home:onboarding', { value: true })
    for (const id of preferences.getFavorites()) current.set(FAVORITE + id, { value: true })
    for (const id of movedFavorites()) current.set(MOVED + id, { value: true })
    const projects = preferences.getRecentProjects(), emojis = preferences.getRecentEmojis()
    if (projects.length) current.set('recent:projects', { value: [...projects] })
    if (emojis.length) current.set('recent:emojis', { value: [...emojis] })
    // Only shortcuts and folders can be removed here. Everything else is replaced or kept.
    const next = stampChanges(synced, current, key => readable && (key.startsWith(ITEM) || key.startsWith(FOLDER)))
    remember(next)
    return next
  }
  function remember(next: StampedMap) {
    if (synced && stableStringify(next) === stableStringify(synced)) return
    synced = next
    try { localStorage.setItem(SYNC_KEY, JSON.stringify(next)) } catch { /* This session still knows its changes. */ }
  }
  function applyHome(next: StampedMap) {
    // Never replace data a newer version wrote.
    if (localStorage.getItem('gdm-world:home:v1') !== null && !homeStore.readable()) return
    const positions = (key: string) => new Map((next[key]?.value as string[] | undefined ?? []).map((id, index) => [id, index]))
    const order = positions('home:order')
    const folderOrder = positions('home:folders')
    const folders = Object.entries(next).flatMap(([key, { value }]) => key.startsWith(FOLDER) && value !== null ? [value as HomeFolder] : [])
      .sort((a, b) => (folderOrder.get(a.id) ?? Infinity) - (folderOrder.get(b.id) ?? Infinity) || compareStrings(a.id, b.id))
    const addresses = new Set<string>()
    const items = Object.entries(next).flatMap(([key, { value }]) => key.startsWith(ITEM) && value !== null ? [value as HomeItem] : [])
      .sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) || a.addedAt - b.addedAt || compareStrings(a.id, b.id))
      .filter(item => {
        const address = normalizeUrlKey(item.url)
        return !addresses.has(address) && !!addresses.add(address)
      })
    const state = parseHomeState({ v: 1, items, folders, settings: next['home:settings']?.value })
    if (stableStringify(state) !== stableStringify(homeStore.get())) homeStore.set(state)
    if (next['home:onboarding'] && !onboardingDone()) finishOnboarding()
  }
  function store(key: string, value: unknown) {
    const text = JSON.stringify(value)
    if (value === undefined || localStorage.getItem(key) === text) return false
    localStorage.setItem(key, text)
    return true
  }

  return {
    app: APP_ID,
    schema: 'gdm-world.personal.v1',
    snapshot: () => ({ v: 1, entries: entries(), preferences: portablePreferences(preferences.latest()), records: records.get().sort(compareSigned) }),
    parse: parsePersonalSnapshot,
    merge: (local, remote) => ({ v: 1, entries: mergeStamped(local.entries, remote.entries),
      preferences: portablePreferences(mergePreferences(local.preferences, remote.preferences)),
      records: [...new Map([...local.records, ...remote.records].map(record => [record.signature, record])).values()].sort(compareSigned) }),
    apply(next) {
      // Changes made while the checkpoint was downloading are stamped now and win.
      const merged = mergeStamped(entries(), next.entries)
      const under = (prefix: string) => Object.keys(merged).filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length))
      applyHome(merged)
      addMovedFavorites(under(MOVED))
      preferences.addFavorites(under(FAVORITE))
      store(RECENT_PROJECTS_KEY, merged['recent:projects']?.value)
      store(RECENT_EMOJIS_KEY, merged['recent:emojis']?.value)
      let modelChanged = false
      for (const did of under(VRM)) {
        modelChanged = store(settingKey(did), (merged[VRM + did].value as { model: unknown }).model) || modelChanged
      }
      remember(merged)
      preferences.merge(next.preferences)
      records.merge(next.records)
      if (modelChanged) changed()
    },
    subscribe(callback) {
      const off = [homeStore.subscribe(callback), preferences.subscribe(callback), records.subscribe(callback)]
      return () => { for (const stop of off) stop() }
    },
    parts: {
      maxBytes: SEALED_VRM_BYTES,
      list: state => [...new Set([...imageIds(state.preferences), ...modelIds(state.entries)])].map(id => ({ id, size: 0 })),
      has: async id => isModel(id) ? models.has(id) : await isPinnedBlob(id) || images.has(id),
      read: id => isModel(id) ? models.read(id) : images.read(id),
      write: (id, bytes) => isModel(id) ? models.write(id, bytes) : images.write(id, bytes),
    },
  }
}

export type PersonalVault = VaultController

/** Off until the person turns it on: that creates a private code no one else knows. */
export function createPersonalVault(options: Parameters<typeof createPersonalAdapter>[0]): PersonalVault {
  const connection = createVaultConnection()
  const vault = createVault({ adapter: createPersonalAdapter(options), transport: connection.transport })
  const off = vault.subscribe(({ status }) => connection.observe(status))
  return {
    ...vault,
    restoreNow() { connection.retry(); return vault.restoreNow() },
    dispose() { off(); vault.dispose() },
  }
}

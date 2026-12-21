import { bounded, isObject, LIMITS, validDate } from '../wires'
import { normalizeUrlKey, safeHostname } from './homeUrl'
import { isHomeUrl, validWorkId } from './workId'

const KEY = 'gdm-world:home:v1'
export const MAX_HOME_ID = 64
/** Large enough for a small data: image without filling the browser's storage. */
export const MAX_BACKGROUND = 500_000

export type HomeItem = {
  id: string; url: string; title: string; hostname: string; addedAt: number
  /** Set for GDM catalog works (their project ID). */
  workId?: string
  /** The viewer renamed a catalog work, so its current catalog title is not shown instead. */
  customTitle?: true
  folderId?: string
}
export type HomeFolder = { id: string; title: string }
export type TileStyle = 'standard' | 'frosted'
export type HomeSettings = { backgroundUrl: string; tileStyle: TileStyle; accentColor: string }
export type HomeState = { items: HomeItem[]; folders: HomeFolder[]; settings: HomeSettings }

export const defaultHomeSettings = (): HomeSettings => ({ backgroundUrl: '', tileStyle: 'standard', accentColor: '' })
const emptyState = (): HomeState => ({ items: [], folders: [], settings: defaultHomeSettings() })

export const validTileStyle = (value: unknown): value is TileStyle => value === 'standard' || value === 'frosted'
export const validAccentColor = (value: unknown): value is string =>
  typeof value === 'string' && (value === '' || /^#[0-9a-fA-F]{6}$/.test(value))
/** Backgrounds this app can show. */
export const isDisplayableBackground = (value: string) =>
  /^data:image\//i.test(value) || /^https?:\/\/[^\s]+$/i.test(value)
/** TC Home may have kept a `mist:` reference: it is preserved even though it is not shown here. */
export const validBackground = (value: unknown): value is string => typeof value === 'string'
  && value.length <= MAX_BACKGROUND && (value === '' || isDisplayableBackground(value) || /^mist:[^\s]+$/.test(value))

export function parseHomeItem(value: unknown): HomeItem | undefined {
  if (!isObject(value) || !bounded(value.id, MAX_HOME_ID) || !isHomeUrl(value.url) || !bounded(value.title, LIMITS.title)
    || !bounded(value.hostname, 255) || !validDate(value.addedAt)) return undefined
  return {
    id: value.id, url: value.url, title: value.title, hostname: value.hostname, addedAt: value.addedAt,
    ...(validWorkId(value.workId) ? { workId: value.workId } : {}),
    ...(value.customTitle === true ? { customTitle: true as const } : {}),
    ...(bounded(value.folderId, MAX_HOME_ID) ? { folderId: value.folderId } : {}),
  }
}

export function parseHomeFolder(value: unknown): HomeFolder | undefined {
  if (!isObject(value) || !bounded(value.id, MAX_HOME_ID) || !bounded(value.title, LIMITS.title)) return undefined
  return { id: value.id, title: value.title.trim() }
}

export function parseHomeFolders(value: unknown): HomeFolder[] {
  const folders = new Map<string, HomeFolder>()
  for (const raw of Array.isArray(value) ? value : []) {
    const folder = parseHomeFolder(raw)
    if (folder && !folders.has(folder.id)) folders.set(folder.id, folder)
  }
  return [...folders.values()]
}

export function parseHomeSettings(value: unknown): HomeSettings {
  const settings = defaultHomeSettings()
  if (!isObject(value)) return settings
  if (validBackground(value.backgroundUrl)) settings.backgroundUrl = value.backgroundUrl
  if (validTileStyle(value.tileStyle)) settings.tileStyle = value.tileStyle
  if (validAccentColor(value.accentColor)) settings.accentColor = value.accentColor
  return settings
}

/** Original v1 data has no folders. Keep its order and return orphaned shortcuts to the grid. */
export function parseHomeState(value: unknown): HomeState {
  if (!isObject(value) || value.v !== 1) return emptyState()
  const folders = parseHomeFolders(value.folders)
  const folderIds = new Set(folders.map(folder => folder.id))
  const ids = new Set<string>()
  const items: HomeItem[] = []
  for (const raw of Array.isArray(value.items) ? value.items : []) {
    const item = parseHomeItem(raw)
    if (!item || ids.has(item.id)) continue
    if (item.folderId && !folderIds.has(item.folderId)) delete item.folderId
    ids.add(item.id)
    items.push(item)
  }
  return { items, folders, settings: parseHomeSettings(value.settings) }
}

export function findHomeItem(items: readonly HomeItem[], url: string, workId?: string) {
  const key = normalizeUrlKey(url)
  return items.find(item => workId !== undefined && item.workId === workId || normalizeUrlKey(item.url) === key)
}

export function createHomeStore() {
  let state = emptyState()
  // The stored text `state` came from. A failed write leaves it behind, so the live state survives.
  let seen: string | null = null
  // Data written by a newer version stays untouched.
  let writable = true
  let persistRequested = false
  // Whether the live state is what storage holds.
  let saved = true
  const listeners = new Set<() => void>()

  function get(): HomeState {
    let raw: string | null
    try { raw = localStorage.getItem(KEY) } catch { return state }
    if (raw === seen) return state
    seen = raw
    writable = true
    saved = true
    try {
      const value: unknown = JSON.parse(raw ?? 'null')
      if (isObject(value) && typeof value.v === 'number' && value.v > 1) writable = false
      state = parseHomeState(value)
    } catch {
      state = emptyState()
    }
    return state
  }

  function write(next: HomeState) {
    if (!writable) return false
    try {
      const raw = JSON.stringify({ v: 1, ...next })
      localStorage.setItem(KEY, raw)
      seen = raw
      return true
    } catch { return false /* Quota or restricted storage. */ }
  }

  /** Keeps the live state even when it could not be stored. */
  function set(next: HomeState) {
    state = next
    saved = write(next)
    for (const callback of listeners) callback()
  }

  function relocate(current: HomeState, item: HomeItem, folderId: string | undefined, index?: number) {
    if (folderId !== undefined && !current.folders.some(folder => folder.id === folderId)) return
    const siblings = current.items.filter(entry => entry.folderId === folderId)
    const target = index === undefined ? undefined : siblings[Math.max(0, Math.min(siblings.length - 1, index))]
    if (target === item || (!target && item.folderId === folderId)) return
    const items = current.items.filter(entry => entry !== item)
    // Moving within a grid replaces the target's position. Entering another grid inserts before it.
    const order = item.folderId === folderId ? current.items : items
    const to = target ? order.indexOf(target) : items.length
    const moved = { ...item }
    if (folderId) moved.folderId = folderId
    else delete moved.folderId
    items.splice(to, 0, moved)
    set({ ...current, items })
  }

  function requestPersistence() {
    if (persistRequested) return
    persistRequested = true
    try { void navigator.storage?.persist?.().catch(() => {}) } catch { /* Optional. */ }
  }

  return {
    get,
    set(next: HomeState) {
      get()
      set(next)
    },
    /** Switches to `next` only if it could be stored; otherwise nothing changes and it returns false. */
    trySet(next: HomeState) {
      get()
      if (!write(next)) return false
      state = next
      saved = true
      for (const callback of listeners) callback()
      return true
    },
    /** Appends a shortcut unless the same address or work is already there. */
    add({ url, title, workId }: { url: string; title: string; workId?: string }): HomeItem | undefined {
      const current = get()
      if (!isHomeUrl(url)) return undefined
      const existing = findHomeItem(current.items, url, workId)
      if (existing) return existing
      const hostname = safeHostname(url)
      const item: HomeItem = {
        id: crypto.randomUUID(), url, hostname, addedAt: Date.now(),
        title: title.trim().slice(0, LIMITS.title).trim() || hostname,
        ...(validWorkId(workId) ? { workId } : {}),
      }
      set({ ...current, items: [...current.items, item] })
      requestPersistence()
      return item
    },
    /** Returns false when the address is invalid or already used by another shortcut. */
    update(id: string, { url, title }: { url: string; title: string }) {
      const current = get()
      const item = current.items.find(entry => entry.id === id)
      const name = title.trim().slice(0, LIMITS.title).trim()
      if (!item || !isHomeUrl(url) || !name || findHomeItem(current.items.filter(entry => entry.id !== id), url)) return false
      const next: HomeItem = { ...item, url, title: name, hostname: safeHostname(url) }
      if (normalizeUrlKey(url) !== normalizeUrlKey(item.url)) {
        // A different address is no longer that catalog work.
        delete next.workId
        delete next.customTitle
      } else if (next.workId && name !== item.title) next.customTitle = true
      set({ ...current, items: current.items.map(entry => entry.id === id ? next : entry) })
      return true
    },
    saved: () => saved,
    /** Whether an absent shortcut was really removed, rather than lost, unreadable or from a newer version. */
    readable() {
      get()
      try { return writable && isObject(JSON.parse(localStorage.getItem(KEY) ?? 'null')) } catch { return false }
    },
    /**
     * Moves catalog shortcuts to their work's current address and title, so they keep opening
     * and naming it offline. An address another shortcut already has is left alone, and so is
     * a title the viewer chose.
     */
    syncWorks(target: (workId: string) => { url: string; title: string } | undefined) {
      const current = get()
      const items = [...current.items]
      let changed = false
      for (const [index, item] of items.entries()) {
        const next = item.workId === undefined ? undefined : target(item.workId)
        if (!next) continue
        const moves = next.url !== item.url && isHomeUrl(next.url)
          && !findHomeItem(items.filter(entry => entry.id !== item.id), next.url)
        // A work that could not move keeps its old name with its old address.
        if (!moves && next.url !== item.url) continue
        const name = next.title.trim().slice(0, LIMITS.title).trim()
        const title = !item.customTitle && name || item.title
        if (!moves && title === item.title) continue
        items[index] = moves ? { ...item, url: next.url, hostname: safeHostname(next.url), title } : { ...item, title }
        changed = true
      }
      if (changed) set({ ...current, items })
    },
    remove(id: string) {
      const current = get()
      set({ ...current, items: current.items.filter(item => item.id !== id) })
    },
    createFolder(title: string) {
      const folder = parseHomeFolder({ id: crypto.randomUUID(), title })
      if (!folder) return
      const current = get()
      set({ ...current, folders: [...current.folders, folder] })
      requestPersistence()
      return folder
    },
    renameFolder(id: string, title: string) {
      const folder = parseHomeFolder({ id, title })
      const current = get()
      if (!folder || !current.folders.some(entry => entry.id === id)) return
      set({ ...current, folders: current.folders.map(entry => entry.id === id ? folder : entry) })
    },
    removeFolder(id: string) {
      const current = get()
      const folders = current.folders.filter(folder => folder.id !== id)
      const items = current.items.map(item => {
        if (item.folderId !== id) return item
        const next = { ...item }
        delete next.folderId
        return next
      })
      set({ ...current, items, folders })
    },
    moveFolder(id: string, index: number) {
      const current = get()
      const folders = [...current.folders]
      const from = folders.findIndex(folder => folder.id === id)
      if (from < 0 || from === index) return
      folders.splice(Math.max(0, index), 0, ...folders.splice(from, 1))
      set({ ...current, folders })
    },
    moveToFolder(id: string, folderId?: string, index?: number) {
      const current = get()
      const item = current.items.find(entry => entry.id === id)
      if (item) relocate(current, item, folderId, index)
    },
    /** Move within the shortcut's own grid, preserving the order of every other grid. */
    move(id: string, index: number) {
      const current = get()
      const item = current.items.find(entry => entry.id === id)
      if (item) relocate(current, item, item.folderId, index)
    },
    setSettings(patch: Partial<HomeSettings>) {
      const current = get()
      set({ ...current, settings: parseHomeSettings({ ...current.settings, ...patch }) })
    },
    subscribe(callback: () => void) {
      listeners.add(callback)
      const changed = (event: StorageEvent) => { if (event.key === KEY || event.key === null) callback() }
      window.addEventListener('storage', changed)
      return () => {
        listeners.delete(callback)
        window.removeEventListener('storage', changed)
      }
    },
  }
}

export const homeStore = createHomeStore()

const ONBOARDING_KEY = 'gdm-world:home-onboarding:v1'
export function onboardingDone() {
  try { return localStorage.getItem(ONBOARDING_KEY) !== null } catch { return false }
}
export function finishOnboarding() {
  try { localStorage.setItem(ONBOARDING_KEY, '1') } catch { /* Best effort. */ }
}

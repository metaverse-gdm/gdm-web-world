import { compareStrings, stableStringify } from './wireSign'
import { MAX_RECENT_EMOJIS, validEmoji } from './emoji'
import { bounded, hasOnly, isObject, LIMITS, validCid, validContentRating, validDate, validId, validMediaList, validProjectKind, validProjectLanguages, validRecruitment, validReviewQuestion, validVisibility } from './wires'
import type { ProjectFields, ProjectRecruitment, ProjectText } from './wires'
import { validWorkId } from './launcher/workId'

const KEY = 'gdm-world:preferences:v1'
const FAVORITES_KEY = 'gdm-world:favorites:v1'
export const RECENT_EMOJIS_KEY = 'gdm-world:recent-emojis:v1'
export const RECENT_PROJECTS_KEY = 'gdm-world:recent-projects:v1'
const MAX_RECENT_PROJECTS = 5
// Favorites are shared by every preferences instance in this tab.
const favoriteListeners = new Set<() => void>()
export function subscribeFavorites(callback: () => void) {
  favoriteListeners.add(callback)
  const changed = (event: StorageEvent) => { if (event.key === FAVORITES_KEY || event.key === null) callback() }
  window.addEventListener('storage', changed)
  return () => {
    favoriteListeners.delete(callback)
    window.removeEventListener('storage', changed)
  }
}
export type Theme = 'light' | 'dark'
export type AmbientSize = 'compact' | 'wide' | 'extra-wide'
export const DEFAULT_AMBIENT_SIZE: AmbientSize = 'wide'
export type RecruitmentDraft = ProjectRecruitment & { enabled: boolean }
export type Draft = ProjectText & Pick<ProjectFields, 'kind' | 'lang' | 'translations' | 'thumbnailCid' | 'thumbnailUrl' | 'media' | 'groupId' | 'vrchatWorld' | 'contentRating' | 'reviewQuestion' | 'visibility'> & {
  url: string; gameUrl?: string; bgmUrl?: string; highlights?: string; repoUrl: string; tags: string
  recruitment?: RecruitmentDraft
}
type Entry<T> = { at: number; value: T }
export type Preferences = {
  v: 1; displayName?: Entry<string>; theme?: Entry<Theme>; soundEnabled?: Entry<boolean>; bgmHintShown?: Entry<boolean>; showConnectionStatus?: Entry<boolean>; ambientSize?: Entry<AmbientSize>; mcpEnabled?: Entry<boolean>; mcpWriteEnabled?: Entry<boolean>; drafts: Record<string, Entry<Draft | null>>
}
export const emptyDraft = (): Draft => ({ title: '', summary: '', description: '', url: '', repoUrl: '', tags: '' })
const emptyPreferences = (): Preferences => ({ v: 1, drafts: {} })
const validTheme = (value: unknown): value is Theme => value === 'light' || value === 'dark'
const validAmbientSize = (value: unknown): value is AmbientSize => value === 'compact' || value === 'wide' || value === 'extra-wide'
const validBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const validSlot = (slot: string) => slot === 'new' || validId(slot)
const validDraft = (value: unknown): value is Draft => isObject(value)
  && hasOnly(value, ['title', 'summary', 'description', 'kind', 'lang', 'translations', 'url', 'gameUrl', 'bgmUrl', 'highlights', 'repoUrl', 'tags', 'thumbnailCid', 'thumbnailUrl', 'media', 'groupId', 'recruitment', 'vrchatWorld', 'contentRating', 'reviewQuestion', 'visibility'])
  && (value.visibility === undefined || validVisibility(value.visibility))
  && (value.vrchatWorld === undefined || value.vrchatWorld === true)
  && (value.contentRating === undefined || validContentRating(value.contentRating))
  && (value.kind === undefined || validProjectKind(value.kind))
  && validProjectLanguages(value, true)
  && (value.media === undefined || validMediaList(value.media, true))
  && (value.groupId === undefined || validId(value.groupId))
  && (value.recruitment === undefined || validRecruitment(value.recruitment, true))
  && bounded(value.title, LIMITS.title, true) && bounded(value.summary, LIMITS.summary, true)
  && bounded(value.description, LIMITS.description, true) && bounded(value.url, LIMITS.url, true)
  && (value.gameUrl === undefined || bounded(value.gameUrl, LIMITS.url, true))
  && (value.bgmUrl === undefined || bounded(value.bgmUrl, LIMITS.url, true))
  && (value.highlights === undefined || bounded(value.highlights, LIMITS.recordBytes, true))
  && (value.reviewQuestion === undefined || validReviewQuestion(value.reviewQuestion, true))
  && bounded(value.repoUrl, LIMITS.url, true) && bounded(value.tags, LIMITS.tags * (LIMITS.tag + 2), true)
  && (value.thumbnailCid === undefined || validCid(value.thumbnailCid))
  && (value.thumbnailUrl === undefined || value.thumbnailCid === undefined && bounded(value.thumbnailUrl, LIMITS.url, true))

function entry<T>(value: unknown, check: (v: unknown) => v is T): value is Entry<T> {
  return isObject(value) && hasOnly(value, ['at', 'value']) && validDate(value.at) && check(value.value)
}
const validName = (value: unknown): value is string => bounded(value, LIMITS.displayName, true)
const draftValue = (value: unknown): value is Draft | null => value === null || validDraft(value)

export function parsePreferences(value: unknown): Preferences {
  if (!isObject(value) || !hasOnly(value, ['v', 'displayName', 'theme', 'soundEnabled', 'bgmHintShown', 'showConnectionStatus', 'ambientSize', 'mcpEnabled', 'mcpWriteEnabled', 'drafts']) || value.v !== 1 || !isObject(value.drafts)
    || (value.displayName !== undefined && !entry(value.displayName, validName))
    || (value.theme !== undefined && !entry(value.theme, validTheme))
    || (value.soundEnabled !== undefined && !entry(value.soundEnabled, validBoolean))
    || (value.bgmHintShown !== undefined && !entry(value.bgmHintShown, validBoolean))
    || (value.showConnectionStatus !== undefined && !entry(value.showConnectionStatus, validBoolean))
    || (value.ambientSize !== undefined && !entry(value.ambientSize, validAmbientSize))
    || (value.mcpEnabled !== undefined && !entry(value.mcpEnabled, validBoolean))
    || (value.mcpWriteEnabled !== undefined && !entry(value.mcpWriteEnabled, validBoolean))) throw new Error('Invalid local preferences')
  const drafts: Preferences['drafts'] = {}
  for (const [slot, draft] of Object.entries(value.drafts)) {
    if (!validSlot(slot) || !entry(draft, draftValue)) throw new Error('Invalid draft')
    drafts[slot] = draft
  }
  return { v: 1, displayName: value.displayName, theme: value.theme, soundEnabled: value.soundEnabled, bgmHintShown: value.bgmHintShown, showConnectionStatus: value.showConnectionStatus, ambientSize: value.ambientSize, mcpEnabled: value.mcpEnabled, mcpWriteEnabled: value.mcpWriteEnabled, drafts }
}

function newer<T>(a?: Entry<T>, b?: Entry<T>): Entry<T> | undefined {
  if (!a || !b) return a ?? b
  return (a.at - b.at || compareStrings(stableStringify(a.value), stableStringify(b.value))) >= 0 ? a : b
}
export function mergePreferences(a: Preferences, b: Preferences): Preferences {
  const drafts: Preferences['drafts'] = {}
  for (const slot of [...new Set([...Object.keys(a.drafts), ...Object.keys(b.drafts)])].sort()) {
    const next = newer(a.drafts[slot], b.drafts[slot])
    if (next) drafts[slot] = next
  }
  return { v: 1, displayName: newer(a.displayName, b.displayName), theme: newer(a.theme, b.theme),
    soundEnabled: newer(a.soundEnabled, b.soundEnabled), bgmHintShown: newer(a.bgmHintShown, b.bgmHintShown),
    showConnectionStatus: newer(a.showConnectionStatus, b.showConnectionStatus), ambientSize: newer(a.ambientSize, b.ambientSize), mcpEnabled: newer(a.mcpEnabled, b.mcpEnabled),
    mcpWriteEnabled: newer(a.mcpWriteEnabled, b.mcpWriteEnabled), drafts }
}

export function createLocalPreferences() {
  let state = emptyPreferences()
  let readable = false
  const listeners = new Set<() => void>()
  let favorites = new Set<string>()
  // The stored text `favorites` came from. A failed write leaves it behind, so the live set survives.
  let favoritesText: string | null = null
  let recentEmojis: string[] = []
  let recentProjects: string[] = []
  function readRecentProjects() {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(RECENT_PROJECTS_KEY) ?? 'null')
      if (Array.isArray(raw)) recentProjects = [...new Set(raw.filter(validId))].slice(0, MAX_RECENT_PROJECTS)
    } catch { /* Keep the live recents if storage is unavailable. */ }
    return recentProjects
  }
  function readRecentEmojis() {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(RECENT_EMOJIS_KEY) ?? '[]')
      if (Array.isArray(raw)) recentEmojis = [...new Set(raw.filter(validEmoji))].slice(0, MAX_RECENT_EMOJIS)
    } catch { /* Keep the live recents if storage is unavailable. */ }
  }
  function readFavorites() {
    try {
      const text = localStorage.getItem(FAVORITES_KEY)
      if (text === favoritesText) return
      const raw: unknown = JSON.parse(text ?? '[]')
      if (Array.isArray(raw)) favorites = new Set(raw.filter(validWorkId))
      favoritesText = text
    } catch { /* Keep the live favorites if storage is unavailable. */ }
  }
  function writeFavorites(next: Set<string>) {
    favorites = next
    try {
      const text = JSON.stringify([...next])
      localStorage.setItem(FAVORITES_KEY, text)
      favoritesText = text
    } catch { /* Best effort. */ }
    for (const callback of listeners) callback()
    for (const callback of favoriteListeners) callback()
  }
  function read() {
    try {
      const raw = localStorage.getItem(KEY)
      if (raw !== null) state = mergePreferences(state, parsePreferences(JSON.parse(raw)))
      readable = true
    } catch { /* Keep the live state and leave the unreadable copy untouched. */ }
  }
  function update(next: () => Preferences) {
    const before = stableStringify(state)
    read()
    state = mergePreferences(state, next())
    if (before === stableStringify(state)) return
    if (readable) try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* Best effort. */ }
    for (const callback of listeners) callback()
  }
  read()
  readFavorites()
  const stamp = (previous?: number) => Math.max(Date.now(), (previous ?? 0) + 1)
  return {
    get: () => state,
    getRecentProjects: (): readonly string[] => readRecentProjects(),
    rememberProject(projectId: string) {
      if (!validId(projectId)) return
      recentProjects = [projectId, ...readRecentProjects().filter(id => id !== projectId)].slice(0, MAX_RECENT_PROJECTS)
      try { localStorage.setItem(RECENT_PROJECTS_KEY, JSON.stringify(recentProjects)) } catch { /* Best effort. */ }
    },
    getRecentEmojis(): readonly string[] {
      readRecentEmojis()
      return recentEmojis
    },
    rememberEmoji(emoji: string) {
      if (!validEmoji(emoji)) return
      readRecentEmojis()
      recentEmojis = [emoji, ...recentEmojis.filter(value => value !== emoji)].slice(0, MAX_RECENT_EMOJIS)
      try { localStorage.setItem(RECENT_EMOJIS_KEY, JSON.stringify(recentEmojis)) } catch { /* Best effort. */ }
    },
    /** Work IDs: catalog project IDs, and `url:` IDs for everything else. */
    getFavorites(): ReadonlySet<string> {
      readFavorites()
      return favorites
    },
    /** Favorites are only added by imports now; they are moved to HOME and otherwise left as stored. */
    addFavorites(workIds: readonly string[]) {
      readFavorites()
      const next = new Set([...favorites, ...workIds.filter(validWorkId)])
      if (next.size !== favorites.size) writeFavorites(next)
    },
    /**
     * Stores favorites together with the HOME they were imported with: if either cannot be stored,
     * both stay as they were and it returns false.
     */
    importFavorites(workIds: readonly string[], saveHome: () => boolean): boolean {
      readFavorites()
      const added = workIds.filter(validWorkId)
      if (!added.length) return saveHome()
      const next = new Set([...favorites, ...added])
      const text = JSON.stringify([...next])
      let previous: string | null
      try {
        previous = localStorage.getItem(FAVORITES_KEY)
        if (text !== previous) localStorage.setItem(FAVORITES_KEY, text)
      } catch { return false }
      if (!saveHome()) {
        try {
          if (previous === null) localStorage.removeItem(FAVORITES_KEY)
          else if (text !== previous) localStorage.setItem(FAVORITES_KEY, previous)
        } catch { /* The extra favorites only wait to be moved to HOME. */ }
        return false
      }
      favorites = next
      favoritesText = text
      for (const callback of listeners) callback()
      for (const callback of favoriteListeners) callback()
      return true
    },
    setName(value: string) {
      if (validName(value)) update(() => ({ ...emptyPreferences(), displayName: { at: stamp(state.displayName?.at), value } }))
    },
    setTheme(value: Theme) {
      update(() => ({ ...emptyPreferences(), theme: { at: stamp(state.theme?.at), value } }))
    },
    setSoundEnabled(value: boolean) {
      update(() => ({ ...emptyPreferences(), soundEnabled: { at: stamp(state.soundEnabled?.at), value } }))
    },
    /** Returns true only on the first successful playback on this device. */
    markBgmHintShown() {
      read()
      if (state.bgmHintShown?.value) return false
      update(() => ({ ...emptyPreferences(), bgmHintShown: { at: stamp(state.bgmHintShown?.at), value: true } }))
      return true
    },
    watchSound() {
      const changed = (event: StorageEvent) => {
        if (event.key !== KEY && event.key !== null) return
        const before = state.soundEnabled?.value
        read()
        if (before !== state.soundEnabled?.value) for (const callback of listeners) callback()
      }
      window.addEventListener('storage', changed)
      return () => window.removeEventListener('storage', changed)
    },
    setShowConnectionStatus(value: boolean) {
      update(() => ({ ...emptyPreferences(), showConnectionStatus: { at: stamp(state.showConnectionStatus?.at), value } }))
    },
    setAmbientSize(value: AmbientSize) {
      if (validAmbientSize(value)) update(() => ({ ...emptyPreferences(), ambientSize: { at: stamp(state.ambientSize?.at), value } }))
    },
    setMcpEnabled(value: boolean) {
      update(() => ({ ...emptyPreferences(), mcpEnabled: { at: stamp(state.mcpEnabled?.at), value } }))
    },
    setMcpWriteEnabled(value: boolean) {
      update(() => ({ ...emptyPreferences(), mcpWriteEnabled: { at: stamp(state.mcpWriteEnabled?.at), value } }))
    },
    // Publication is origin-local: disabling it in one tab must also stop any
    // provider still alive in another tab. Leave other preferences unchanged.
    watchMcpEnabled() {
      function storageChanged(event: StorageEvent) {
        if (event.key !== KEY && event.key !== null) return
        try {
          const raw = localStorage.getItem(KEY)
          const stored = raw === null ? undefined : parsePreferences(JSON.parse(raw))
          const next = raw === null ? undefined : newer(state.mcpEnabled, stored?.mcpEnabled)
          const write = raw === null ? undefined : newer(state.mcpWriteEnabled, stored?.mcpWriteEnabled)
          if (next === state.mcpEnabled && write === state.mcpWriteEnabled) return
          state = { ...state, mcpEnabled: next, mcpWriteEnabled: write }
          for (const callback of listeners) callback()
        } catch { /* Keep the live setting if storage is unreadable. */ }
      }
      window.addEventListener('storage', storageChanged)
      return () => window.removeEventListener('storage', storageChanged)
    },
    setDraft(slot: string, value: Draft | null) {
      if (validSlot(slot) && draftValue(value)) {
        update(() => ({ v: 1, drafts: { [slot]: { at: stamp(state.drafts[slot]?.at), value } } }))
      }
    },
    /** Includes what other tabs stored since the last change here. */
    latest() { read(); return state },
    /** Newer values win field by field, as between tabs. */
    merge(next: Preferences) { update(() => next) },
    subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb) } },
  }
}

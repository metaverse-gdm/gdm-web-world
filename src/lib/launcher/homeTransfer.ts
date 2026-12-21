import { bounded, isObject, LIMITS, validDate } from '../wires'
import { makeTitle, normalizeUrlKey, safeHostname } from './homeUrl'
import { isDisplayableBackground, MAX_HOME_ID, parseHomeFolders, validAccentColor, validBackground, validTileStyle } from './homeStore'
import type { HomeFolder, HomeItem, HomeSettings, HomeState } from './homeStore'
import { isHomeUrl, validWorkId } from './workId'

/**
 * Every HOME this browser can store must be importable again. localStorage holds about 5 Mi UTF-16
 * units per site, each at most 3 bytes in the exported UTF-8 (its indentation stays within that).
 */
export const MAX_IMPORT_BYTES = 16_000_000
const FORMAT = 'gdm-world-home'
/** TC Home's official export file (docs/home-export.md in tc-home). */
const TC_FORMAT = 'tc-home-export'

export type ImportTheme = 'light' | 'dark' | 'auto'
export type ImportData = {
  /** In the exported order, without duplicates inside the file. */
  items: HomeItem[]
  folders: HomeFolder[]
  /** Only the settings the file actually provides. */
  settings: Partial<HomeSettings>
  favorites: string[]
  /** Entries repeated inside the file. */
  repeated: number
  /** Entries without a usable http(s) address. */
  invalid: number
  fromTcHome: boolean
  /** Only for TC Home data that has settings. */
  theme?: ImportTheme
  /** The background is a reference into mist storage (TC Home's); the image itself is not in the data. */
  mistBackground: boolean
}
export type ImportError = 'tooLarge' | 'invalid' | 'unsupportedVersion'
export type ImportResult = { data: ImportData } | { error: ImportError }
export type ImportMode = 'merge' | 'replace'

export function exportHome(state: HomeState, favorites: Iterable<string>, now = Date.now()) {
  return JSON.stringify({ format: FORMAT, v: 1, exportedAt: now, items: state.items, folders: state.folders, settings: state.settings, favorites: [...favorites] }, null, 2)
}

/** localStorage values arrive either as JSON text or already parsed. */
function decoded(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return undefined }
}

function importedSettings(value: unknown): Partial<HomeSettings> {
  const settings: Partial<HomeSettings> = {}
  if (!isObject(value)) return settings
  if (validBackground(value.backgroundUrl)) settings.backgroundUrl = value.backgroundUrl
  if (validTileStyle(value.tileStyle)) settings.tileStyle = value.tileStyle
  if (validAccentColor(value.accentColor)) settings.accentColor = value.accentColor
  return settings
}

/** TC Home's theme, or the `darkMode` flag its older versions wrote. */
function importedTheme({ theme, darkMode }: Record<string, unknown>): ImportTheme {
  if (theme === 'light' || theme === 'dark' || theme === 'auto') return theme
  if (typeof darkMode === 'boolean') return darkMode ? 'dark' : 'light'
  return 'auto'
}

/** `ownFields` keeps the catalog link, which only GDM World writes. */
function importedItems(values: unknown[], now: number, ownFields: boolean, folders: HomeFolder[]) {
  const folderIds = new Set(folders.map(folder => folder.id))
  const items: HomeItem[] = []
  const keys = new Set<string>()
  const ids = new Set<string>()
  let repeated = 0
  let invalid = 0
  for (const value of values) {
    const url = isObject(value) && typeof value.url === 'string' ? value.url.trim() : undefined
    if (!isObject(value) || !isHomeUrl(url)) { invalid++; continue }
    const key = normalizeUrlKey(url)
    if (keys.has(key)) { repeated++; continue }
    keys.add(key)
    const hostname = safeHostname(url)
    const title = typeof value.title === 'string' ? value.title.trim().slice(0, LIMITS.title).trim() : ''
    const id = bounded(value.id, MAX_HOME_ID) && !ids.has(value.id) ? value.id : crypto.randomUUID()
    ids.add(id)
    items.push({
      id, url, hostname,
      ...(typeof value.folderId === 'string' && folderIds.has(value.folderId) ? { folderId: value.folderId } : {}),
      title: title || makeTitle(hostname),
      addedAt: validDate(value.addedAt) ? value.addedAt : now,
      ...(ownFields && validWorkId(value.workId) ? { workId: value.workId } : {}),
      ...(ownFields && value.customTitle === true ? { customTitle: true as const } : {}),
    })
  }
  return { items, repeated, invalid }
}

/** Accepts a GDM World export, a TC Home export file, snapshot, sites array or localStorage dump. */
export function parseImport(text: string, now = Date.now()): ImportResult {
  if (new TextEncoder().encode(text).length > MAX_IMPORT_BYTES) return { error: 'tooLarge' }
  // trim() also removes a leading byte-order mark.
  const value = decoded(text.trim())
  let sites: unknown
  let settings: unknown
  let favorites: unknown
  let source: 'gdm' | 'tcExport' | 'tcOther' = 'tcOther'
  if (Array.isArray(value)) sites = value
  else if (isObject(value) && typeof value.format === 'string') {
    if (value.format === TC_FORMAT) {
      if (value.version !== 1) return { error: 'unsupportedVersion' }
      if (!isObject(value.settings)) return { error: 'invalid' }
      source = 'tcExport'
      sites = value.sites
      settings = value.settings
    } else if (value.format === FORMAT) {
      if (typeof value.v === 'number' && value.v > 1) return { error: 'unsupportedVersion' }
      if (value.v !== 1) return { error: 'invalid' }
      source = 'gdm'
      ;({ items: sites, settings, favorites } = value)
    }
  } else if (isObject(value) && value.version === 1 && Array.isArray(value.sites)) {
    ({ sites, settings } = value)
  } else if (isObject(value) && ('tc-home-sites' in value || 'tc-home-settings' in value)) {
    sites = decoded(value['tc-home-sites']) ?? []
    settings = decoded(value['tc-home-settings'])
  }
  if (!Array.isArray(sites)) return { error: 'invalid' }
  const folders = source === 'gdm' && isObject(value) ? parseHomeFolders(value.folders) : []
  const imported = importedItems(sites, now, source !== 'tcExport', folders)
  // An export whose every address is unusable is a broken file, not an empty HOME.
  if (source === 'tcExport' && sites.length && !imported.items.length) return { error: 'invalid' }
  const parsed = importedSettings(settings)
  return { data: {
    ...imported, folders,
    settings: parsed,
    favorites: Array.isArray(favorites) ? [...new Set(favorites.filter(validWorkId))] : [],
    fromTcHome: source !== 'gdm',
    ...(source !== 'gdm' && isObject(settings) ? { theme: importedTheme(settings) } : {}),
    mistBackground: !!parsed.backgroundUrl?.startsWith('mist:'),
  } }
}

/** An import never clears a background or accent colour the viewer already has, nor hides a shown background. */
function mergedSettings(current: HomeSettings, imported: Partial<HomeSettings>): HomeSettings {
  const keepShown = imported.backgroundUrl?.startsWith('mist:') && isDisplayableBackground(current.backgroundUrl)
  return {
    backgroundUrl: (keepShown ? '' : imported.backgroundUrl) || current.backgroundUrl,
    tileStyle: imported.tileStyle ?? current.tileStyle,
    accentColor: imported.accentColor || current.accentColor,
  }
}

export function previewImport(current: HomeState, data: ImportData, favorites: ReadonlySet<string>) {
  const keys = new Set(current.items.map(item => normalizeUrlKey(item.url)))
  const imported = new Set(data.items.map(item => normalizeUrlKey(item.url)))
  const added = data.items.filter(item => !keys.has(normalizeUrlKey(item.url))).length
  return {
    added,
    duplicates: data.items.length - added + data.repeated,
    invalid: data.invalid,
    /** Shortcuts that exist only here and would be removed by replacing. */
    removed: current.items.filter(item => !imported.has(normalizeUrlKey(item.url))).length,
    background: mergedSettings(current.settings, data.settings).backgroundUrl !== current.settings.backgroundUrl,
    favorites: data.favorites.filter(id => !favorites.has(id)).length,
  }
}

/** `merge` keeps the current order and appends new entries; `replace` uses the imported order. */
export function mergeImport(current: HomeState, data: ImportData, mode: ImportMode): HomeState {
  const existing = new Map(current.items.map(item => [normalizeUrlKey(item.url), item]))
  const base = mode === 'merge' ? current.items : []
  const incoming = mode === 'merge' ? data.items.filter(item => !existing.has(normalizeUrlKey(item.url))) : data.items
  const ids = new Set(base.map(item => item.id))
  const folders = mode === 'merge' ? [...current.folders] : []
  const titles = new Map(folders.map(folder => [folder.id, folder.title]))
  const folderIds = new Map<string, string>()
  const incomingFolders = new Set(incoming.map(item => item.folderId))
  for (const folder of data.folders) {
    if (titles.get(folder.id) === folder.title) continue
    // A repeated merge shouldn't add an empty copy of a locally renamed folder.
    if (titles.has(folder.id) && !incomingFolders.has(folder.id)) continue
    const id = titles.has(folder.id) ? crypto.randomUUID() : folder.id
    folderIds.set(folder.id, id)
    titles.set(id, folder.title)
    folders.push({ ...folder, id })
  }
  const added = incoming.map(item => {
    const next = { ...item }
    if (item.folderId) next.folderId = folderIds.get(item.folderId) ?? item.folderId
    if (ids.has(next.id)) next.id = crypto.randomUUID()
    ids.add(next.id)
    // Keep the catalog link of a shortcut the imported file knows only by address.
    const known = existing.get(normalizeUrlKey(item.url))
    if (!next.workId && known?.workId) next.workId = known.workId
    return next
  })
  return { items: [...base, ...added], folders, settings: mergedSettings(current.settings, data.settings) }
}

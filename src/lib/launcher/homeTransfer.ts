import { bounded, isObject, LIMITS, validDate } from '../wires'
import { makeTitle, normalizeUrlKey, safeHostname } from './homeUrl'
import { MAX_HOME_ID, validAccentColor, validBackground, validTileStyle } from './homeStore'
import type { HomeItem, HomeSettings, HomeState } from './homeStore'
import { isHomeUrl, validWorkId } from './workId'

export const MAX_IMPORT_BYTES = 1_000_000
const FORMAT = 'gdm-world-home'

export type ImportData = {
  /** In the exported order, without duplicates inside the file. */
  items: HomeItem[]
  /** Only the settings the file actually provides. */
  settings: Partial<HomeSettings>
  favorites: string[]
  /** Entries repeated inside the file. */
  repeated: number
  /** Entries without a usable http(s) address. */
  invalid: number
}
export type ImportResult = { data: ImportData } | { error: 'tooLarge' | 'invalid' }
export type ImportMode = 'merge' | 'replace'

export function exportHome(state: HomeState, favorites: Iterable<string>, now = Date.now()) {
  return JSON.stringify({ format: FORMAT, v: 1, exportedAt: now, items: state.items, settings: state.settings, favorites: [...favorites] }, null, 2)
}

/** localStorage values arrive either as JSON text or already parsed. */
function decoded(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return undefined }
}

function importedSettings(value: unknown): Partial<HomeSettings> {
  const settings: Partial<HomeSettings> = {}
  if (!isObject(value)) return settings
  // TC Home's theme (or legacy darkMode) is ignored: GDM World has one theme for the whole site.
  if (validBackground(value.backgroundUrl)) settings.backgroundUrl = value.backgroundUrl
  if (validTileStyle(value.tileStyle)) settings.tileStyle = value.tileStyle
  if (validAccentColor(value.accentColor)) settings.accentColor = value.accentColor
  return settings
}

function importedItems(values: unknown[], now: number) {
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
      title: title || makeTitle(hostname),
      addedAt: validDate(value.addedAt) ? value.addedAt : now,
      ...(validWorkId(value.workId) ? { workId: value.workId } : {}),
      ...(value.customTitle === true ? { customTitle: true as const } : {}),
    })
  }
  return { items, repeated, invalid }
}

/** Accepts a GDM World export, a TC Home snapshot, a TC Home sites array or a TC Home localStorage dump. */
export function parseImport(text: string, now = Date.now()): ImportResult {
  if (new TextEncoder().encode(text).length > MAX_IMPORT_BYTES) return { error: 'tooLarge' }
  const value = decoded(text.trim())
  let sites: unknown
  let settings: unknown
  let favorites: unknown
  if (Array.isArray(value)) sites = value
  else if (isObject(value) && value.format === FORMAT && value.v === 1) {
    ({ items: sites, settings, favorites } = value)
  } else if (isObject(value) && value.version === 1 && Array.isArray(value.sites)) {
    ({ sites, settings } = value)
  } else if (isObject(value) && ('tc-home-sites' in value || 'tc-home-settings' in value)) {
    sites = decoded(value['tc-home-sites']) ?? []
    settings = decoded(value['tc-home-settings'])
  }
  if (!Array.isArray(sites)) return { error: 'invalid' }
  return { data: {
    ...importedItems(sites, now),
    settings: importedSettings(settings),
    favorites: Array.isArray(favorites) ? [...new Set(favorites.filter(validWorkId))] : [],
  } }
}

/** An import never clears a background or accent colour the viewer already has. */
function mergedSettings(current: HomeSettings, imported: Partial<HomeSettings>): HomeSettings {
  return {
    backgroundUrl: imported.backgroundUrl || current.backgroundUrl,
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
  const added = incoming.map(item => {
    const next = { ...item }
    if (ids.has(next.id)) next.id = crypto.randomUUID()
    ids.add(next.id)
    // Keep the catalog link of a shortcut the imported file knows only by address.
    const known = existing.get(normalizeUrlKey(item.url))
    if (!next.workId && known?.workId) next.workId = known.workId
    return next
  })
  return { items: [...base, ...added], settings: mergedSettings(current.settings, data.settings) }
}

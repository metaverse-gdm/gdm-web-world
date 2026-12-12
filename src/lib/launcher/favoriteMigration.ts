import type { Language } from '../languages'
import { validId } from '../wires'
import type { ProjectRecord } from '../wires'
import { urlEntry } from './discover'
import { catalogTarget } from './catalogTarget'
import { homeStore } from './homeStore'
import { isUrlWorkId } from './workId'

// Favorites are now HOME shortcuts. The favorites key itself is the viewer's data and is only read here.
const KEY = 'gdm-world:favorites-migrated:v1'

// Remembered so a moved favorite that is later removed from HOME stays removed.
let moved = new Set<string>()
// The stored text `moved` came from. A failed write leaves it behind, so the live set survives.
let seen: string | null = null

function read() {
  try {
    const text = localStorage.getItem(KEY)
    if (text !== seen) {
      const raw: unknown = JSON.parse(text ?? '[]')
      moved = new Set(Array.isArray(raw) ? raw.filter(id => typeof id === 'string') : [])
      seen = text
    }
  } catch { /* Keep the live set if storage is unavailable. */ }
  return moved
}

function write() {
  try {
    const text = JSON.stringify([...moved])
    localStorage.setItem(KEY, text)
    seen = text
  } catch { /* Best effort. */ }
}

export const movedFavorites = (): ReadonlySet<string> => read()
export function addMovedFavorites(ids: readonly string[]) {
  const done = read()
  const before = done.size
  for (const id of ids) done.add(id)
  if (done.size !== before) write()
}

/** Favorites not yet on HOME. Exports carry only these, so a moved favorite removed from HOME does not return on another device. */
export function unmovedFavorites(favorites: ReadonlySet<string>) {
  const done = read()
  return [...favorites].filter(id => !done.has(id))
}

/** Catalog favorites that still wait for the catalog to say where they go. */
export function pendingWorkFavorites(favorites: ReadonlySet<string>, projects?: ReadonlyMap<string, ProjectRecord>) {
  const done = read()
  // Works the catalog already has are moved by migrateFavorites right after this render.
  return [...favorites].filter(id => validId(id) && !done.has(id) && !projects?.has(id)).length
}

/** Adds not yet moved favorites to HOME. Addresses need nothing; catalog works need the catalog. */
export function migrateFavorites(favorites: ReadonlySet<string>, projects: ReadonlyMap<string, ProjectRecord> | undefined, language: Language) {
  const done = read()
  let changed = false
  for (const id of favorites) {
    if (done.has(id)) continue
    if (isUrlWorkId(id)) {
      const { url, title } = urlEntry(id, homeStore.get().items, language, '', '')
      homeStore.add({ url, title })
    } else {
      const project = projects?.get(id)
      if (!project) continue
      const target = catalogTarget(project, language)
      // A work without an address has nothing to launch.
      if (target) homeStore.add({ ...target, workId: id })
    }
    // A shortcut that could not be stored is tried again next time.
    if (!homeStore.saved()) continue
    done.add(id)
    changed = true
  }
  if (changed) write()
}

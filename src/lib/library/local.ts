import { LIMITS, threadKinds, validId } from '../wires'
import type { ThreadKind } from '../wires'

const KEY = 'gdm-world:library:v1'
const DRAFT_KEY = 'gdm-world:library-draft:v1'
const MAX_IDS = 1000

/** `groupId` is a group, `MEMBERS_SCOPE` for approved members, or null for everyone. Absent until the writer or the screen has chosen. */
export type ThreadDraft = { title: string; text: string; kind: ThreadKind; projectId?: string; groupId?: string | null }
type Saved = { learned: string[]; bookmarks: string[] }

export function readJson(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') } catch { return null }
}
const ids = (value: unknown) => Array.isArray(value) ? value.filter(validId).slice(0, MAX_IDS) : []

/** What this person marked for themselves. It stays in this browser. */
export function createLibraryLocal(changed: () => void) {
  const read = (): Saved => {
    const saved = readJson(KEY) as Partial<Saved> | null
    return { learned: ids(saved?.learned), bookmarks: ids(saved?.bookmarks) }
  }
  let state = read()
  function toggle(name: keyof Saved, id: string) {
    // Another tab may have changed the list since it was read here.
    const latest = read()
    const list = latest[name]
    state = { ...latest, [name]: list.includes(id) ? list.filter(entry => entry !== id) : [id, ...list].slice(0, MAX_IDS) }
    try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* Kept for this visit. */ }
    changed()
  }
  const stored = (event: StorageEvent) => {
    if (event.key !== KEY && event.key !== null) return
    state = read()
    changed()
  }
  window.addEventListener('storage', stored)
  return {
    learned: (): readonly string[] => state.learned,
    bookmarks: (): readonly string[] => state.bookmarks,
    toggleLearned: (id: string) => toggle('learned', id),
    toggleBookmark: (id: string) => toggle('bookmarks', id),
    getDraft(): ThreadDraft | undefined {
      const saved = readJson(DRAFT_KEY) as Partial<ThreadDraft> | null
      if (!saved || typeof saved.title !== 'string' || typeof saved.text !== 'string') return undefined
      return { title: saved.title.slice(0, LIMITS.title), text: saved.text.slice(0, LIMITS.threadText),
        kind: threadKinds.find(kind => kind === saved.kind) ?? 'guide',
        ...(validId(saved.projectId) && { projectId: saved.projectId }),
        ...((saved.groupId === null || validId(saved.groupId)) && { groupId: saved.groupId }) }
    },
    /** Returns false when the browser could not keep the draft. */
    saveDraft(draft: ThreadDraft | null): boolean {
      try {
        if (draft) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
        else localStorage.removeItem(DRAFT_KEY)
        return true
      } catch { return false }
    },
    dispose() { window.removeEventListener('storage', stored) },
  }
}
export type LibraryLocal = ReturnType<typeof createLibraryLocal>

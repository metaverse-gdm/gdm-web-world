import type { ProjectFields } from './wires'

/** What a viewer chose to see of works their authors marked as adult. */
export type AdultMode = 'hide' | 'blur' | 'show'
/** How one work's media may be presented to this viewer. */
export type MediaAccess = 'open' | 'blur' | 'blocked'
export type AdultSettings = { confirmed: boolean; mode: AdultMode }

const KEY = 'gdm-world:adult-content:v1'
export const adultModes = ['hide', 'blur', 'show'] as const
const listeners = new Set<() => void>()

/** Only an explicit `adult` makes a work adult; old records and unknown values are all ages. */
export const isAdultWork = (project: Pick<ProjectFields, 'contentRating'>) => project.contentRating === 'adult'

const validMode = (value: unknown): value is AdultMode => adultModes.some(mode => mode === value)

/** The stored self-declaration lives only on this device. Without it nothing adult is shown. */
export function readAdultSettings(): AdultSettings {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (typeof stored === 'object' && stored !== null && 'confirmed' in stored && stored.confirmed === true
      && 'mode' in stored && validMode(stored.mode)) return { confirmed: true, mode: stored.mode }
  } catch { /* Unreadable storage means the default: nothing adult is shown. */ }
  return { confirmed: false, mode: 'hide' }
}

/** A mode that was never confirmed behaves as `hide`. */
export const effectiveAdultMode = ({ confirmed, mode }: AdultSettings): AdultMode => confirmed ? mode : 'hide'

function write(settings: AdultSettings | null) {
  try {
    if (settings) localStorage.setItem(KEY, JSON.stringify(settings))
    else localStorage.removeItem(KEY)
  } catch { /* Best effort: the viewer stays on the safe default. */ }
  for (const callback of listeners) callback()
}

/** Record the self-declaration (18 or older) together with the chosen mode. */
export const confirmAdultAge = (mode: Exclude<AdultMode, 'hide'>) => write({ confirmed: true, mode })
/** Back to the default; the declaration is forgotten. */
export const revokeAdultAge = () => write(null)
/** Only lowers or keeps the confirmation; showing adult works always goes through `confirmAdultAge`. */
export function setAdultMode(mode: AdultMode) {
  const current = readAdultSettings()
  if (mode === 'hide') write(current.confirmed ? { confirmed: true, mode } : null)
  else if (current.confirmed) write({ confirmed: true, mode })
}

export function subscribeAdultSettings(callback: () => void) {
  listeners.add(callback)
  const changed = (event: StorageEvent) => { if (event.key === KEY || event.key === null) callback() }
  window.addEventListener('storage', changed)
  return () => {
    listeners.delete(callback)
    window.removeEventListener('storage', changed)
  }
}

export function mediaAccess(project: Pick<ProjectFields, 'contentRating'>, settings: AdultSettings): MediaAccess {
  if (!isAdultWork(project)) return 'open'
  const mode = effectiveAdultMode(settings)
  return mode === 'show' ? 'open' : mode === 'blur' ? 'blur' : 'blocked'
}

/** Works the viewer asked not to see stay out of lists, search results and the garden. */
export const listedFor = (project: Pick<ProjectFields, 'contentRating'>, settings: AdultSettings) =>
  !isAdultWork(project) || effectiveAdultMode(settings) !== 'hide'

export function listedProjects<T extends Pick<ProjectFields, 'contentRating'>>(projects: Iterable<T>, settings: AdultSettings): T[] {
  return [...projects].filter(project => listedFor(project, settings))
}

import { validId } from './wires'

const KEY = 'gdm-world:feedback-return:v1'
const listeners = new Set<() => void>()
/** Stands in for the stored value while storage cannot be written. */
let unsaved: { projectId?: string } | undefined

/** The work whose feedback form led this visitor to the membership request, if it is still to be revisited. */
export function feedbackReturn(): string | undefined {
  if (unsaved) return unsaved.projectId
  try {
    const stored = localStorage.getItem(KEY)
    return validId(stored) ? stored : undefined
  } catch { return undefined }
}

function write(projectId?: string) {
  unsaved = undefined
  try {
    if (projectId) localStorage.setItem(KEY, projectId)
    else localStorage.removeItem(KEY)
  } catch { unsaved = { projectId } }
  for (const callback of listeners) callback()
}

/** Stays on this device: never published, never put in a vault. Only the latest work is kept. */
export const rememberFeedbackReturn = (projectId: string) => write(projectId)
export const clearFeedbackReturn = () => write()

export function subscribeFeedbackReturn(callback: () => void) {
  listeners.add(callback)
  const changed = (event: StorageEvent) => { if (event.key === KEY || event.key === null) callback() }
  window.addEventListener('storage', changed)
  return () => {
    listeners.delete(callback)
    window.removeEventListener('storage', changed)
  }
}

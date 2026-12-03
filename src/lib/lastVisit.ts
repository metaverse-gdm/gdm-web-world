const KEY = 'gdm-world:last-visit:v1'
const SAVE_INTERVAL_MS = 60_000
let previousVisit: number | undefined
let stop: (() => void) | undefined

export function getPreviousVisit(): number | undefined {
  return previousVisit
}

export function isNewSinceVisit(createdAt: number, lastVisit: number | undefined): boolean {
  return lastVisit !== undefined && Number.isFinite(createdAt) && createdAt > lastVisit
}

/** Snapshot the previous visit once per app session, then checkpoint this one.
 * Cleanup is useful for tests and app teardown. Storage is best effort. */
export function initLastVisit(): () => void {
  if (stop) return stop
  previousVisit = undefined
  try {
    const raw = localStorage.getItem(KEY)
    const at = Number(raw)
    if (raw !== null && Number.isSafeInteger(at) && at > 0 && at <= Date.now()) previousVisit = at
  } catch { /* Storage may be unavailable. */ }
  function save() {
    try { localStorage.setItem(KEY, String(Date.now())) } catch { /* Best effort. */ }
  }
  function visibilityChanged() {
    if (document.hidden) save()
  }
  save()
  document.addEventListener('visibilitychange', visibilityChanged)
  window.addEventListener('pagehide', save)
  const timer = setInterval(() => { if (!document.hidden) save() }, SAVE_INTERVAL_MS)
  function cleanup() {
    if (stop !== cleanup) return
    clearInterval(timer)
    document.removeEventListener('visibilitychange', visibilityChanged)
    window.removeEventListener('pagehide', save)
    stop = undefined
  }
  stop = cleanup
  return stop
}

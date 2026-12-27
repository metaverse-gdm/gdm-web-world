import { useEffect, useState } from 'preact/hooks'
import { DAY_MS } from '../lib/delegation'
import { isRecentWork, RECENT_WORK_MS } from '../lib/projectSearch'
import type { ProjectRecord } from '../lib/wires'

/** The "registered in the last 7 days" switch. Works drop out as they pass the limit while the page stays open. */
export function useRecentFilter(projects: readonly ProjectRecord[]) {
  const [recent, setRecent] = useState(false)
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    if (!recent) return
    const ends = projects.filter(project => isRecentWork(project, now)).map(project => project.createdAt + RECENT_WORK_MS + 1)
    if (!ends.length) return
    // Checking at least daily keeps the delay valid even when this device's clock is far behind.
    const timer = setTimeout(() => setNow(Date.now()), Math.min(DAY_MS, Math.max(0, Math.min(...ends) - Date.now())))
    return () => clearTimeout(timer)
  }, [recent, projects, now])

  return {
    recent, recentAt: recent ? now : undefined,
    setRecent(value: boolean) { setNow(Date.now()); setRecent(value) },
  }
}

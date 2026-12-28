import { useMemo } from 'preact/hooks'
import { useCatalogWaiting } from '../components/EmptyCatalog'
import { awaitsFeedback } from '../lib/nextFeedback'
import { isRecentWork } from '../lib/projectSearch'
import type { Runtime } from '../lib/runtime'
import type { ProjectRecord } from '../lib/wires'

/** The catalog once all announced history has arrived. Until then a response may be missing, so "none yet" must not be claimed. */
export function useCaughtUpCatalog(runtime: Runtime | undefined) {
  const { waitingForPeers, restoring } = useCatalogWaiting(runtime)
  return runtime && !waitingForPeers && !restoring && runtime.getNetwork().caughtUp ? runtime.getCatalog() : undefined
}

/** Works to mark as having no response, only while the list is narrowed to recent ones. */
export function useAwaitingFeedback(runtime: Runtime | undefined, projects: readonly ProjectRecord[], recentAt: number | undefined): ReadonlySet<string> {
  const catalog = useCaughtUpCatalog(recentAt === undefined ? undefined : runtime)
  return useMemo(() => new Set(catalog && recentAt !== undefined
    ? projects.filter(project => isRecentWork(project, recentAt) && awaitsFeedback(catalog, project)).map(project => project.projectId)
    : []), [catalog, projects, recentAt])
}

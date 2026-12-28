import { useMemo } from 'preact/hooks'
import { useCatalogWaiting } from '../components/EmptyCatalog'
import { awaitsFeedback } from '../lib/nextFeedback'
import { isRecentWork } from '../lib/projectSearch'
import type { Runtime } from '../lib/runtime'
import type { ProjectRecord } from '../lib/wires'

/**
 * Works to mark as having no response, only while the list is narrowed to recent ones.
 * Empty until the announced history has arrived, because a response may still be on its way.
 */
export function useAwaitingFeedback(runtime: Runtime | undefined, projects: readonly ProjectRecord[], recentAt: number | undefined): ReadonlySet<string> {
  const filtering = recentAt === undefined ? undefined : runtime
  const { waitingForPeers, restoring } = useCatalogWaiting(filtering)
  const catalog = filtering && !waitingForPeers && !restoring && filtering.getNetwork().caughtUp ? filtering.getCatalog() : undefined
  return useMemo(() => new Set(catalog && recentAt !== undefined
    ? projects.filter(project => isRecentWork(project, recentAt) && awaitsFeedback(catalog, project)).map(project => project.projectId)
    : []), [catalog, projects, recentAt])
}

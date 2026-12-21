import type { Language } from '../languages'
import { localizedProject } from '../localizedProject'
import { isHttpUrl } from '../wires'
import type { ProjectRecord } from '../wires'

/** Where a catalog work opens now, and what it is called. */
export function catalogTarget(project: ProjectRecord, language: Language) {
  const url = [project.gameUrl, project.url].find(isHttpUrl)
  return url ? { url, title: localizedProject(project, language).title } : undefined
}

/** A shortcut for a work with no external address. Do not copy page query parameters into HOME. */
export function catalogDetailUrl(projectId: string) {
  const url = new URL(location.href)
  url.search = ''
  url.hash = `/p/${projectId}`
  return url.href
}

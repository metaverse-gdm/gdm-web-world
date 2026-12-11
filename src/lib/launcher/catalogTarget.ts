import type { Language } from '../languages'
import { localizedProject } from '../localizedProject'
import { isHttpUrl } from '../wires'
import type { ProjectRecord } from '../wires'

/** Where a catalog work opens now, and what it is called. */
export function catalogTarget(project: ProjectRecord, language: Language) {
  const url = [project.gameUrl, project.url].find(isHttpUrl)
  return url ? { url, title: localizedProject(project, language).title } : undefined
}

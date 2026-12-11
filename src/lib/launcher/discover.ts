import { documentLanguages } from '../../i18n'
import type { Language } from '../languages'
import { isAdultWork } from '../adultContent'
import { localizedProject } from '../localizedProject'
import { isHttpUrl, personId } from '../wires'
import type { ProjectRecord } from '../wires'
import { findAppGuide } from './appGuide'
import type { AiNeed, Purpose } from './appGuide'
import registry from './tcRegistry.json'
import { urlKeyOf, urlWorkId, workIdMatchesUrl } from './workId'
import type { HomeItem } from './homeStore'
import { makeTitle, safeHostname } from './homeUrl'

/** One thing a visitor can open, whether it comes from the TC registry, the GDM catalog or HOME. */
export type WorkEntry = {
  workId: string; url: string; title: string; source: string
  description?: string; firstRun?: string; purposes: Purpose[]; ai?: AiNeed
  /** Set for GDM catalog works, which have a detail page. */
  projectId?: string
  /** The creator of a catalog work, whose page the card links to. */
  creator?: { did: string; name: string }
}

export function tcEntries(language: Language, source: string): WorkEntry[] {
  return registry.map(({ url, title }) => {
    const guide = findAppGuide(url)
    return {
      workId: urlWorkId(url), url, title, source,
      description: guide?.description?.[language], firstRun: guide?.firstRun[language],
      purposes: guide?.purposes ?? [], ai: guide?.ai,
    }
  })
}

/** Catalog works that can be opened. They carry no purpose or AI metadata, and none is invented. */
export function catalogEntries(projects: Iterable<ProjectRecord>, language: Language, creatorName: (did: string) => string): WorkEntry[] {
  const entries: WorkEntry[] = []
  for (const project of projects) {
    if (isAdultWork(project)) continue
    const url = [project.gameUrl, project.url].find(isHttpUrl)
    if (!url) continue
    const { title, summary } = localizedProject(project, language)
    const did = personId(project)
    entries.push({
      workId: project.projectId, projectId: project.projectId, url, title,
      source: 'GDM World', creator: { did, name: creatorName(did) }, description: summary, purposes: [],
    })
  }
  return entries
}

/** One neutral order for every source. */
export function sortByTitle(entries: WorkEntry[], language: Language) {
  const collator = new Intl.Collator(documentLanguages[language])
  return [...entries].sort((a, b) => collator.compare(a.title, b.title) || collator.compare(a.workId, b.workId))
}

/** Filters need purposes and AI needs, which community works do not declare; callers show those apart. */
export function filterEntries(entries: WorkEntry[], purpose: Purpose | 'all', withoutAi: boolean) {
  return entries.filter(entry => (purpose === 'all' || entry.purposes.includes(purpose))
    && (!withoutAi || entry.ai === 'none' || entry.ai === 'optional'))
}

/** Describe a favorited address from the TC registry or the HOME shortcut that has it. */
export function urlEntry(workId: string, items: readonly HomeItem[], language: Language, tcSource: string, linkSource: string): WorkEntry {
  const entries = tcEntries(language, tcSource)
  const exact = entries.find(entry => entry.workId === workId)
  if (exact) return exact
  // A legacy ID can fit several addresses: an exact shortcut, then any shortcut, then a registry app.
  const item = items.find(entry => urlWorkId(entry.url) === workId) ?? items.find(entry => workIdMatchesUrl(workId, entry.url))
  const known = !item && entries.find(entry => workIdMatchesUrl(workId, entry.url))
  if (known) return known
  // An imported favorite without a shortcut still has its normalized address.
  const url = item?.url ?? `https://${urlKeyOf(workId)}`
  return { workId, url, title: item?.title ?? makeTitle(safeHostname(url)), source: linkSource, purposes: [] }
}

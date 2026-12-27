import { documentLanguages } from '../../i18n'
import type { Language } from '../languages'
import { projectKind } from '../projectKind'
import { localizedProject } from '../localizedProject'
import { isHttpUrl } from '../wires'
import type { ProjectKind, ProjectRecord } from '../wires'
import { catalogDetailUrl } from './catalogTarget'
import { findAppGuide } from './appGuide'
import type { AiNeed, Purpose } from './appGuide'
import registry from './tcRegistry.json'
import { urlKeyOf, urlWorkId, workIdMatchesUrl } from './workId'
import type { HomeItem } from './homeStore'
import { makeTitle, safeHostname } from './homeUrl'

/** One thing a visitor can open, whether it comes from the TC registry, the GDM catalog or HOME. */
export type WorkEntry = {
  workId: string; url: string; title: string; source: string
  description?: string; firstRun?: string; device?: string; purposes: Purpose[]; ai?: AiNeed
  /** For apps where only some features need AI: what works without it, and what needs it. */
  aiSplit?: { without: string; with: string; url?: string }
  /** Set for GDM catalog works, which have a detail page. */
  projectId?: string
  kind?: ProjectKind
  project?: ProjectRecord
}

export function tcEntries(language: Language, source: string): WorkEntry[] {
  return registry.map(({ url, title }) => {
    const guide = findAppGuide(url)
    return {
      workId: urlWorkId(url), url, title, source,
      description: guide?.description?.[language], firstRun: guide?.firstRun[language], device: guide?.device?.[language],
      purposes: guide?.purposes ?? [], ai: guide?.ai,
      aiSplit: guide?.ai === 'optional'
        ? { without: guide.withoutAi[language], with: guide.withAi[language], url: guide.withoutAiUrl } : undefined,
      kind: guide?.purposes.includes('play') ? 'game' : 'tool',
    }
  })
}

/** The caller applies the viewer's catalog visibility settings before building the list. */
export function catalogEntries(projects: Iterable<ProjectRecord>, language: Language): WorkEntry[] {
  return Array.from(projects, project => {
    const { title, summary } = localizedProject(project, language)
    // Some creators only publish a detail page. It can still be saved to HOME.
    const url = [project.gameUrl, project.url].find(isHttpUrl) ?? catalogDetailUrl(project.projectId)
    return {
      workId: project.projectId, projectId: project.projectId, project, url, title, kind: projectKind(project),
      source: 'GDM World', description: summary, purposes: [],
    }
  })
}

/** One neutral order for every source. */
export function sortByTitle(entries: WorkEntry[], language: Language) {
  const collator = new Intl.Collator(documentLanguages[language])
  return [...entries].sort((a, b) => collator.compare(a.title, b.title) || collator.compare(a.workId, b.workId))
}

/** `withoutAi` keeps every app with something to use without AI. Works that do not say are left out. */
export function filterEntries(entries: WorkEntry[], kind: ProjectKind | 'all', purpose: Purpose | undefined, withoutAi: boolean) {
  return entries.filter(entry => (kind === 'all' || kind === entry.kind)
    && (!purpose || entry.purposes.includes(purpose)) && (!withoutAi || entry.ai === 'none' || entry.ai === 'optional'))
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

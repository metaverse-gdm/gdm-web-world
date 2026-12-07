import { isAdultWork } from './adultContent'
import { compareStrings } from './wireSign'
import type { ProjectRecord } from './wires'

export type ProjectSearchOptions = {
  query?: string; tag?: string; recruitingOnly?: boolean; vrchatOnly?: boolean; sort?: 'createdAt' | 'updatedAt'; locale?: string
  /** Only adult works, or only all-ages works (anything not marked adult). Omitted: both. */
  contentRating?: 'adult' | 'all'
}

/** Shared catalog search, including translated titles and summaries. */
export function searchProjects(entries: Iterable<ProjectRecord>, {
  query = '', tag = '', recruitingOnly = false, vrchatOnly = false, sort = 'updatedAt', locale, contentRating,
}: ProjectSearchOptions = {}) {
  const text = query.trim().toLocaleLowerCase(locale)
  return [...entries].filter(project => (!tag || project.tags.includes(tag))
    && (!recruitingOnly || !!project.recruitment)
    && (!vrchatOnly || project.vrchatWorld === true)
    && (!contentRating || isAdultWork(project) === (contentRating === 'adult'))
    && (!text || [project.title, project.summary, ...project.tags,
      ...Object.values(project.translations ?? {}).flatMap(({ title, summary }) => [title, summary]),
    ].some(field => field.toLocaleLowerCase(locale).includes(text))))
    .sort((a, b) => b[sort] - a[sort] || compareStrings(a.projectId, b.projectId))
}

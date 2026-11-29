import { compareStrings } from './wireSign'
import type { ProjectRecord } from './wires'

export type ProjectSearchOptions = {
  query?: string; tag?: string; recruitingOnly?: boolean; sort?: 'createdAt' | 'updatedAt'; locale?: string
}

/** Shared catalog search, including translated titles and summaries. */
export function searchProjects(entries: Iterable<ProjectRecord>, {
  query = '', tag = '', recruitingOnly = false, sort = 'updatedAt', locale,
}: ProjectSearchOptions = {}) {
  const text = query.trim().toLocaleLowerCase(locale)
  return [...entries].filter(project => (!tag || project.tags.includes(tag))
    && (!recruitingOnly || !!project.recruitment)
    && (!text || [project.title, project.summary, ...project.tags,
      ...Object.values(project.translations ?? {}).flatMap(({ title, summary }) => [title, summary]),
    ].some(field => field.toLocaleLowerCase(locale).includes(text))))
    .sort((a, b) => b[sort] - a[sort] || compareStrings(a.projectId, b.projectId))
}

import { isAdultWork } from './adultContent'
import { DAY_MS } from './delegation'
import { compareStrings } from './wireSign'
import type { ProjectRecord } from './wires'

export const RECENT_WORK_MS = 7 * DAY_MS

/** Whether a work was first registered at most 168 hours ago. Edits keep the first version's `createdAt`. */
export const isRecentWork = ({ createdAt }: Pick<ProjectRecord, 'createdAt'>, now: number) => now - createdAt <= RECENT_WORK_MS

export type ProjectSearchOptions = {
  query?: string; tag?: string; recruitingOnly?: boolean; vrchatOnly?: boolean; sort?: 'createdAt' | 'updatedAt'; locale?: string
  /** Only adult works, or only all-ages works (anything not marked adult). Omitted: both. */
  contentRating?: 'adult' | 'all'
  /** Only works registered in the 7 days up to this time. Omitted: any age. */
  recentAt?: number
}

/** Shared catalog search, including translated titles and summaries. */
export function searchProjects(entries: Iterable<ProjectRecord>, {
  query = '', tag = '', recruitingOnly = false, vrchatOnly = false, sort = 'updatedAt', locale, contentRating, recentAt,
}: ProjectSearchOptions = {}) {
  const text = query.trim().toLocaleLowerCase(locale)
  return [...entries].filter(project => (!tag || project.tags.includes(tag))
    && (!recruitingOnly || !!project.recruitment)
    && (recentAt === undefined || isRecentWork(project, recentAt))
    && (!vrchatOnly || project.vrchatWorld === true)
    && (!contentRating || isAdultWork(project) === (contentRating === 'adult'))
    && (!text || [project.title, project.summary, ...project.tags,
      ...Object.values(project.translations ?? {}).flatMap(({ title, summary }) => [title, summary]),
    ].some(field => field.toLocaleLowerCase(locale).includes(text))))
    .sort((a, b) => b[sort] - a[sort] || compareStrings(a.projectId, b.projectId))
}

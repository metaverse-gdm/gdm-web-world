import { useContext } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { useAdultSettings } from '../../hooks/useAdultSettings'
import { LanguageContext, messages, useMessages } from '../../i18n'
import { isAdultWork, listedFor } from '../../lib/adultContent'
import type { GroupView } from '../../lib/catalogStore'
import { coverFor } from '../../lib/cover'
import { getDisplayName } from '../../lib/identity'
import { localizedProject } from '../../lib/localizedProject'
import { isPlayableUrl } from '../../lib/playableUrl'
import type { Runtime } from '../../lib/runtime'
import { MEMBERS_SCOPE, personId } from '../../lib/wires'
import type { ProjectRecord } from '../../lib/wires'
import { AdultCover } from '../AdultGate'
import { ExternalLink } from '../common'
import { FlowingReviews } from '../FlowingReviews'
import type { FlowItem } from '../FlowingReviews'
import { Icon } from '../Icon'
import { Thumbnail } from '../Thumbnail'

const pad = (value: number) => String(value).padStart(2, '0')
/** Local month, day and time, e.g. 12/24 19:12. */
export function shortTime(at: number) {
  const date = new Date(at)
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
export const TimeText = ({ at }: { at: number }) => <time dateTime={new Date(at).toISOString()}>{shortTime(at)}</time>

export const shortDid = (did: string) => `${did.slice(0, 13)}…${did.slice(-5)}`
export const nameOf = (did: string, runtime: Runtime) => getDisplayName(did, runtime) ?? shortDid(did)

/** What this viewer may see: works they asked not to see also take their threads and skills with them. */
export function useLibrary(runtime: Runtime) {
  const language = useContext(LanguageContext)
  const settings = useAdultSettings()
  const catalog = runtime.getCatalog()
  const self = runtime.getSelf().id
  const view = runtime.library.view()
  const listed = (projectId?: string) => {
    const project = projectId === undefined ? undefined : catalog.projects.get(projectId)
    return !project || listedFor(project, settings)
  }
  return {
    self, member: !!catalog.roles.get(self), catalog, waiting: view.waiting,
    threads: view.threads.filter(thread => listed(thread.projectId)),
    skills: view.skills.filter(skill => listed(skill.projectId)),
    projects: [...catalog.projects.values()].filter(project => listedFor(project, settings)),
    /** Groups the viewer has joined, by name. */
    groups: [...catalog.groups.values()].filter(group => group.members.includes(self))
      .sort((a, b) => a.record.name.localeCompare(b.record.name)) as GroupView[],
    titleOf(projectId?: string) {
      const project = projectId === undefined ? undefined : catalog.projects.get(projectId)
      return project && localizedProject(project, language).title
    },
    /** The name of the readers of a limited post: approved members, or a group. */
    groupName: (groupId?: string) => groupId === undefined ? undefined : groupId === MEMBERS_SCOPE ? messages[language].visibility.members : catalog.groups.get(groupId)?.record.name,
  }
}
export type LibraryModel = ReturnType<typeof useLibrary>

export function reviewItems(runtime: Runtime, projectId: string): FlowItem[] {
  return (runtime.getCatalog().reviews.get(projectId) ?? []).map(review =>
    ({ key: `message:${personId(review)} ${review.reviewId}`, text: review.text, kind: 'message' }))
}
/** A work's cover with its real reviews flowing over it while it has the viewer's attention. */
export function WorkCover({ project, runtime, active }: { project: ProjectRecord; runtime: Runtime; active: boolean }) {
  const items = reviewItems(runtime, project.projectId)
  return <span class="library-cover">
    {isAdultWork(project) ? <AdultCover decorative /> : <Thumbnail {...coverFor(project)} title={project.title} decorative />}
    {items.length > 0 && <FlowingReviews active={active} items={items} />}
  </span>
}

/** Keeps its place when there is nothing to play. */
export function PlayLink({ project, runtime }: { project?: ProjectRecord; runtime: Runtime }) {
  const t = useMessages()
  const url = project && isPlayableUrl(project.gameUrl) ? project.gameUrl : undefined
  if (!project || !url) return <span class="button primary library-play" aria-hidden="true" data-hidden><Icon name="play" /><span>{t.play}</span></span>
  return <ExternalLink href={url} className="button primary library-play" externalIcon={false} onOpen={() => {
    runtime.presence.setPlaying(project.projectId)
    runtime.trackProject(project.projectId, 'click')
  }}><Icon name="play" /><span>{t.play}</span></ExternalLink>
}

export function LockChip({ children }: { children: ComponentChildren }) {
  return <span class="library-lock"><Icon name="lock" />{children}</span>
}
export function AgentBadge() {
  return <span class="library-agent-badge">{useMessages().library.agent}</span>
}

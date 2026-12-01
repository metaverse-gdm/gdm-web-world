import { useContext, useEffect, useId, useState } from 'preact/hooks'
import { openProjectFromCatalog, personHref } from '../hooks/useHashRoute'
import { useGardenFeed } from '../hooks/useGardenFeed'
import { documentLanguages, LanguageContext, useMessages } from '../i18n'
import type { GardenEvent } from '../lib/gardenFeed'
import { narrate } from '../lib/gardenNarration'
import { getDisplayName, useProfile } from '../lib/identity'
import { getPreviousVisit } from '../lib/lastVisit'
import { localizedProject } from '../lib/localizedProject'
import { searchProjects } from '../lib/projectSearch'
import type { Runtime } from '../lib/runtime'
import { Avatar } from './Avatar'
import { EmptyState } from './common'
import { ActivityBadge, GardenMemberCard, useGardenMembers } from './GardenMembers'
import type { GardenMember } from './GardenMembers'
import { Icon } from './Icon'
import { InfoHint } from './InfoHint'
import { ProjectGrid } from './ProjectGrid'
import { matchesKind, ProjectKindTabs } from './ProjectKindTabs'
import type { KindFilter } from './ProjectKindTabs'
import { Select } from './Select'

function GardenHero({ members }: { members: GardenMember[] }) {
  const t = useMessages()
  return <section class="garden-hero" aria-labelledby="garden-title">
    <div class="garden-petals" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <i key={i} />)}</div>
    <div class="garden-hero-copy">
      <h1 id="garden-title">{t.garden.title}</h1>
      <a class="button primary" href="#/people"><Icon name="users" />{t.garden.meetPeople}<Icon name="arrowRight" /></a>
    </div>
    <div class="garden-scene-members">
      {members.slice(0, 5).map(member => <a key={member.did} class="garden-presence-chip" href={personHref(member.did)}>
      <Avatar cid={member.profile?.imageCid} legacyImage={member.profile?.legacyImage} presence={member.presence?.activity} />
        <span class="garden-presence-details"><bdi class="garden-member-name" title={member.name}>{member.name}</bdi><ActivityBadge activity={member.activity} status={member.status} presence={member.presence} /></span>
      </a>)}
    </div>
  </section>
}

function GardenWorks({ runtime, impressionsActive }: { runtime: Runtime; impressionsActive: boolean }) {
  const t = useMessages()
  const [kind, setKind] = useState<KindFilter>('all')
  const [sort, setSort] = useState<'createdAt' | 'updatedAt'>('createdAt')
  const projects = searchProjects([...runtime.getCatalog().projects.values()].filter(project => matchesKind(project, kind)), { sort }).slice(0, 6)
  return <section class="garden-works" aria-labelledby="garden-works-title">
    <h2 id="garden-works-title">{t.garden.works}</h2>
    <div class="garden-works-toolbar">
      <ProjectKindTabs value={kind} onChange={setKind} />
      <Select<'createdAt' | 'updatedAt'> ariaLabel={t.sort} value={sort} onChange={setSort} options={[
        { value: 'createdAt', label: t.garden.newest }, { value: 'updatedAt', label: t.garden.updated },
      ]} />
    </div>
    <ProjectGrid projects={projects} order={projects.map(project => project.projectId).join(',')} label={t.garden.works}
      groupFor={runtime.groupFor} trackProject={runtime.trackProject} impressionsActive={impressionsActive} runtime={runtime} />
    {!projects.length && <EmptyState message={runtime.getCatalog().projects.size ? t.noMatches : t.noProjects} />}
    <a class="button garden-all-works" href="#/works">{t.garden.seeWorks}<Icon name="arrowRight" /></a>
  </section>
}

const eventIcons = {
  'project.published': 'sparkles', 'project.updated': 'edit', 'review.added': 'chat',
  'reaction.added': 'reaction', 'member.joined': 'users',
} as const

function relativeTime(at: number, locale: string) {
  const seconds = (at - Date.now()) / 1000
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  for (const [unit, size] of [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]] as const) {
    if (Math.abs(seconds) >= size) return format.format(Math.trunc(seconds / size), unit)
  }
  return format.format(Math.trunc(seconds), 'second')
}

function FeedItem({ event, runtime }: { event: GardenEvent; runtime: Runtime }) {
  const t = useMessages()
  const language = useContext(LanguageContext)
  const name = getDisplayName(event.actor, runtime) ?? `${event.actor.slice(0, 15)}…${event.actor.slice(-6)}`
  const projectId = 'projectId' in event ? event.projectId : undefined
  const project = projectId ? runtime.getCatalog().projects.get(projectId) : undefined
  const title = project ? localizedProject(project, language).title : ''
  // The localized sentences determine link placement (including punctuation and word order).
  const actorToken = '{actor}'
  const titleToken = '{title}'
  const feed = t.garden.feed
  const text = event.type === 'member.joined' ? feed[event.type](actorToken)
    : event.type === 'project.published' ? feed[event.type](actorToken, title ? titleToken : undefined)
      : event.type === 'reaction.added' ? feed[event.type](actorToken, titleToken, event.emoji)
        : feed[event.type](actorToken, titleToken)
  return <li class="garden-feed-item" data-mine={!!event.mine}>
    <span class="garden-feed-icon"><Icon name={eventIcons[event.type]} /></span>
    <div>
      <p>{text.split(/(\{actor\}|\{title\})/).map((part, index) => part === actorToken
        ? <a key={index} href={personHref(event.actor)}><bdi>{name}</bdi></a>
        : part === titleToken && projectId ? <a key={index} href={`#/p/${projectId}`} onClick={click => {
          if (click.defaultPrevented || click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return
          click.preventDefault()
          click.currentTarget.focus({ preventScroll: true })
          openProjectFromCatalog(projectId)
        }}>{title}</a> : part)}</p>
      <time dateTime={new Date(event.at).toISOString()}>{relativeTime(event.at, documentLanguages[language])}</time>
    </div>
  </li>
}

const compactFeedQuery = '(max-width: 900px)'

function GardenNews({ runtime }: { runtime: Runtime }) {
  const t = useMessages()
  const events = useGardenFeed(runtime)
  const profile = useProfile(runtime.getSelf().id, runtime)
  const [expanded, setExpanded] = useState(false)
  const [compact, setCompact] = useState(() => window.matchMedia(compactFeedQuery).matches)
  const feedId = useId()
  useEffect(() => {
    const media = window.matchMedia(compactFeedQuery)
    const update = () => setCompact(media.matches)
    media.addEventListener('change', update)
    update()
    return () => media.removeEventListener('change', update)
  }, [])
  const limit = compact ? 3 : 5
  const visible = events.slice(0, expanded ? 30 : limit)
  return <aside class="garden-news" aria-labelledby="garden-news-title">
    <h2 id="garden-news-title"><Icon name="mail" />{t.garden.news}</h2>
    <div class="garden-narration">
          <Avatar cid={profile?.imageCid} legacyImage={profile?.legacyImage} large />
      <p>{narrate(events, t, { firstVisit: getPreviousVisit() === undefined })}</p>
    </div>
    {visible.length > 0 && <ul class="garden-feed" id={feedId}>
      {visible.map(event => <FeedItem key={`${event.type}:${event.actor}:${'projectId' in event ? event.projectId : ''}:${'reviewId' in event ? event.reviewId : 'emoji' in event ? event.emoji : ''}`}
        event={event} runtime={runtime} />)}
    </ul>}
    {events.length > limit && <button class="garden-feed-toggle" type="button" aria-controls={feedId} aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>{expanded ? t.garden.lessNews : t.garden.seeNews}<Icon name={expanded ? 'arrowUp' : 'arrowDown'} /></button>}
  </aside>
}

export function GardenPage({ runtime, impressionsActive = true }: { runtime: Runtime; impressionsActive?: boolean }) {
  const t = useMessages()
  const members = useGardenMembers(runtime, true)
  return <div class="garden-page">
    <GardenHero members={members} />
    <div class="garden-columns">
      <GardenNews runtime={runtime} />
      <div class="garden-main">
        <section aria-labelledby="garden-members-title">
          <div class="garden-section-heading">
            <h2 id="garden-members-title">{t.garden.members}</h2><InfoHint>{t.garden.activityHint}</InfoHint>
            <a class="garden-section-link" href="#/people">{t.garden.seeAll}<Icon name="arrowRight" /></a>
          </div>
          {members.length ? <ul class="garden-member-row" aria-label={t.garden.members}>
            {members.slice(0, 4).map(member => <li key={member.did}><GardenMemberCard member={member} /></li>)}
          </ul> : <EmptyState message={t.garden.noMembers} />}
        </section>
        <GardenWorks runtime={runtime} impressionsActive={impressionsActive} />
      </div>
    </div>
  </div>
}

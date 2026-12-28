import { useContext, useEffect, useId, useState } from 'preact/hooks'
import { openProjectFromCatalog, personHref, plazaLink } from '../hooks/useHashRoute'
import { useGardenFeed } from '../hooks/useGardenFeed'
import { useUnreadFeedback } from '../hooks/useUnreadFeedback'
import { useAdultSettings } from '../hooks/useAdultSettings'
import { listedProjects } from '../lib/adultContent'
import { documentLanguages, LanguageContext, useMessages } from '../i18n'
import { reactionMeaning } from '../lib/emoji'
import { gardenEventKey } from '../lib/gardenFeed'
import type { GardenEvent } from '../lib/gardenFeed'
import { narrate } from '../lib/gardenNarration'
import { MeetupNote } from './MeetupNote'
import { SealedWaiting } from './Sealed'
import { aiGardenNarration, narrationInput } from '../lib/gardenNarrationAi'
import { aiConfigured } from '../lib/ai/settings'
import { getDisplayName, useProfile } from '../lib/identity'
import { getPreviousVisit } from '../lib/lastVisit'
import { localizedProject } from '../lib/localizedProject'
import { searchProjects } from '../lib/projectSearch'
import type { Runtime } from '../lib/runtime'
import { confirmFeedback } from '../lib/unreadFeedback'
import { personId } from '../lib/wires'
import { omitDids } from '../lib/standin/context'
import { Avatar } from './Avatar'
import { CatalogSyncStatus, EmptyCatalog, useCatalogWaiting } from './EmptyCatalog'
import { EmptyState } from './common'
import { ActivityBadge, GardenMemberCard, useGardenMembers } from './GardenMembers'
import { GardenConverse } from './GardenConverse'
import type { GardenMember } from './GardenMembers'
import { Icon } from './Icon'
import { InfoHint } from './InfoHint'
import { matchesKind, ProjectKindTabs } from './ProjectKindTabs'
import type { KindFilter } from './ProjectKindTabs'
import { Select } from './Select'
import { WorkList } from './WorkList'

function GardenHero({ members }: { members: GardenMember[] }) {
  const t = useMessages()
  return <section class="garden-hero" aria-labelledby="garden-title">
    <div class="garden-petals" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <i key={i} />)}</div>
    <div class="garden-hero-copy">
      <h1 id="garden-title">{t.garden.title}</h1>
      <a class="button primary" href="#/works">{t.exploreWorks}<Icon name="arrowRight" /></a>
    </div>
    <div class="garden-scene-members">
      {members.slice(0, 5).map(member => <a key={member.did} class="garden-presence-chip" href={personHref(member.did)}>
      <Avatar cid={member.profile?.imageCid} legacyImage={member.profile?.legacyImage} presence={member.presence?.activity} />
        <span class="garden-presence-details"><bdi class="garden-member-name" title={member.name}>{member.name}</bdi><ActivityBadge activity={member.activity} status={member.status} presence={member.presence} /></span>
      </a>)}
    </div>
  </section>
}

function RecentWorks({ runtime }: { runtime: Runtime }) {
  const t = useMessages()
  const language = useContext(LanguageContext)
  const catalog = runtime.getCatalog().projects
  const adult = useAdultSettings()
  const projects = listedProjects(runtime.preferences.getRecentProjects().map(id => catalog.get(id)).filter(project => project !== undefined), adult)
  if (!projects.length) return null
  return <section aria-labelledby="garden-continue-title">
    <h2 id="garden-continue-title">{t.garden.continueWorks}</h2>
    <ul class="garden-recent-works">
      {projects.map(project => <li key={project.projectId}>
        <a class="button" href={`#/p/${project.projectId}`} onClick={click => {
          if (click.defaultPrevented || click.button !== 0 || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return
          click.preventDefault()
          click.currentTarget.focus({ preventScroll: true })
          openProjectFromCatalog(project.projectId)
        }}>{localizedProject(project, language).title}</a>
      </li>)}
    </ul>
  </section>
}

function GardenWorks({ runtime, impressionsActive }: { runtime: Runtime; impressionsActive: boolean }) {
  const t = useMessages()
  const [kind, setKind] = useState<KindFilter>('all')
  const [sort, setSort] = useState<'createdAt' | 'updatedAt'>('createdAt')
  const adult = useAdultSettings()
  const projects = searchProjects(listedProjects(runtime.getCatalog().projects.values(), adult).filter(project => matchesKind(project, kind)), { sort })
  return <section class="garden-works" aria-labelledby="garden-works-title">
    <h2 id="garden-works-title">{t.garden.works}</h2>
    {runtime.getCatalog().projects.size > 0 && <CatalogSyncStatus runtime={runtime} />}
    <SealedWaiting runtime={runtime} />
    <div class="garden-works-toolbar">
      <ProjectKindTabs value={kind} onChange={setKind} />
      <Select<'createdAt' | 'updatedAt'> ariaLabel={t.sort} value={sort} onChange={setSort} options={[
        { value: 'createdAt', label: t.garden.newest }, { value: 'updatedAt', label: t.garden.updated },
      ]} />
    </div>
    <WorkList projects={projects} initial={6} view={`${kind}:${sort}`} label={t.garden.works}
      groupFor={runtime.groupFor} trackProject={runtime.trackProject} impressionsActive={impressionsActive} runtime={runtime} />
    {!projects.length && (runtime.getCatalog().projects.size
      ? <EmptyState message={t.noMatches}><button type="button" onClick={() => setKind('all')}>{t.clearFilters}</button></EmptyState>
      : <EmptyCatalog runtime={runtime} />)}
  </section>
}

const eventIcons = {
  'project.published': 'sparkles', 'project.updated': 'edit', 'review.added': 'chat',
  'reaction.added': 'reaction', 'member.joined': 'users',
  'standin.note': 'mail',
} as const

function relativeTime(at: number, locale: string) {
  const seconds = (at - Date.now()) / 1000
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  for (const [unit, size] of [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]] as const) {
    if (Math.abs(seconds) >= size) return format.format(Math.trunc(seconds / size), unit)
  }
  return format.format(Math.trunc(seconds), 'second')
}

function FeedItem({ event, runtime, reviewText }: { event: GardenEvent; runtime: Runtime; reviewText?: string }) {
  const t = useMessages()
  const language = useContext(LanguageContext)
  const name = omitDids(getDisplayName(event.actor, runtime) ?? t.unnamedPerson)
  const projectId = 'projectId' in event ? event.projectId : undefined
  const project = projectId ? runtime.getCatalog().projects.get(projectId) : undefined
  const title = project ? omitDids(localizedProject(project, language).title) : ''
  // The localized sentences determine link placement (including punctuation and word order).
  const actorToken = '{actor}'
  const titleToken = '{title}'
  const feed = t.garden.feed
  const text = event.type === 'member.joined' ? feed[event.type](actorToken)
    : event.type === 'project.published' || event.type === 'standin.note' ? feed[event.type](actorToken, title ? titleToken : undefined)
      : event.type === 'reaction.added' ? feed[event.type](actorToken, titleToken, event.emoji, reactionMeaning(t.reactionMeanings, event.emoji))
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
      {event.type === 'standin.note' && <p class="garden-note-text">{omitDids(event.text)}</p>}
      {reviewText && <p class="garden-note-text">{reviewText}</p>}
    </div>
  </li>
}

const UNREAD_STEP = 5

/** Everything unconfirmed can be reached from here, however old its signed time is. */
function UnreadFeedback({ events, runtime }: { events: ReturnType<typeof useUnreadFeedback>; runtime: Runtime }) {
  const t = useMessages()
  const id = useId()
  const [limit, setLimit] = useState(UNREAD_STEP)
  if (!events.length) return null
  const visible = events.slice(0, limit)
  return <section class="garden-unread" aria-labelledby={id}>
    <h3 id={id}>{t.garden.unread.count(events.length)}</h3>
    <ul class="garden-feed">
      {visible.map(event => <FeedItem key={gardenEventKey(event)} event={event} runtime={runtime}
        reviewText={event.type === 'review.added' ? runtime.getCatalog().reviews.get(event.projectId)
          ?.find(review => review.reviewId === event.reviewId && personId(review) === event.actor)?.text : undefined} />)}
    </ul>
    <div class="actions">
      <button type="button" onClick={event => {
        // The confirmed items leave the list; keep keyboard users in this panel.
        event.currentTarget.closest<HTMLElement>('.garden-news')?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true })
        setLimit(UNREAD_STEP)
        confirmFeedback(runtime.getSelf().id, visible)
      }}><Icon name="check" />{t.garden.unread.confirm(visible.length)}</button>
      {events.length > limit && <button class="garden-feed-toggle" type="button"
        onClick={() => setLimit(events.length)}>{t.garden.unread.showAll}<Icon name="arrowDown" /></button>}
    </div>
  </section>
}

const compactFeedQuery = '(max-width: 900px)'

function GardenNews({ runtime }: { runtime: Runtime }) {
  const t = useMessages()
  const lang = useContext(LanguageContext)
  const events = useGardenFeed(runtime)
  const unread = useUnreadFeedback(runtime)
  const unreadKeys = new Set(unread.map(gardenEventKey))
  const feed = events.filter(event => !unreadKeys.has(gardenEventKey(event)))
  // Synced late: signed before the previous visit, so the greeting made from the feed would miss it.
  const eventKeys = new Set(events.map(gardenEventKey))
  const late = unread.filter(event => !eventKeys.has(gardenEventKey(event)))
  const profile = useProfile(runtime.getSelf().id, runtime)
  const since = getPreviousVisit()
  const fallback = narrate([...events, ...late], t, { firstVisit: since === undefined })
  const configured = aiConfigured()
  const input = narrationInput(events, actor => getDisplayName(actor, runtime) ?? t.unnamedPerson, projectId => {
    const project = runtime.getCatalog().projects.get(projectId)
    // The greeting may be written by an outside AI service.
    return project && !project.visibility ? localizedProject(project, lang).title : undefined
  }, lang, since === undefined)
  const narrationKey = JSON.stringify([runtime.getSelf().id, since, events, input])
  const [generated, setGenerated] = useState<{ key: string; text: string }>()
  useEffect(() => {
    if (!configured) return
    let active = true
    // Coalesce the burst of records that arrive during peer sync.
    const timer = setTimeout(() => {
      void aiGardenNarration(narrationKey, input).then(text => {
        if (active && text) setGenerated({ key: narrationKey, text })
      })
    }, 700)
    return () => { active = false; clearTimeout(timer) }
  }, [configured, narrationKey, input])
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
  const visible = feed.slice(0, expanded ? 30 : limit)
  return <aside class="garden-news" aria-labelledby="garden-news-title">
    <h2 id="garden-news-title" tabIndex={-1}><Icon name="mail" />{t.garden.news}</h2>
    <div class="garden-narration">
      <Avatar cid={profile?.imageCid} legacyImage={profile?.legacyImage} name={profile?.displayName} large />
      <p>{configured && !late.length && generated?.key === narrationKey ? generated.text : fallback}</p>
    </div>
    <UnreadFeedback events={unread} runtime={runtime} />
    {visible.length > 0 && <ul class="garden-feed" id={feedId}>
      {visible.map(event => <FeedItem key={gardenEventKey(event)} event={event} runtime={runtime} />)}
    </ul>}
    {feed.length > limit && <button class="garden-feed-toggle" type="button" aria-controls={feedId} aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>{expanded ? t.garden.lessNews : t.garden.seeNews}<Icon name={expanded ? 'arrowUp' : 'arrowDown'} /></button>}
  </aside>
}

export function GardenPage({ runtime, impressionsActive = true }: { runtime: Runtime; impressionsActive?: boolean }) {
  const t = useMessages()
  const members = useGardenMembers(runtime, true)
  const { waitingForPeers, waitingForVault } = useCatalogWaiting(runtime)
  return <div class="garden-page">
    <GardenHero members={members} />
    <MeetupNote />
    <RecentWorks runtime={runtime} />
    <div class="garden-columns">
      <GardenNews runtime={runtime} />
      <div class="garden-main">
        <section aria-labelledby="garden-members-title">
          <div class="garden-section-heading">
            <h2 id="garden-members-title">{t.garden.members}</h2><InfoHint>{t.garden.activityHint}</InfoHint>
            {members.length > 0 && <a class="garden-section-link" href="#/people">{t.garden.seeAll}<Icon name="arrowRight" /></a>}
          </div>
          {members.length ? <ul class="garden-member-row" aria-label={t.garden.members}>
            {members.slice(0, 4).map(member => <li key={member.did}><GardenMemberCard member={member} runtime={runtime} /></li>)}
          </ul> : !waitingForPeers && !waitingForVault && <EmptyState message={t.garden.noMembers} />}
          <GardenConverse members={members} runtime={runtime} />
          <a class="button" href="#/plaza" onClick={plazaLink}><Icon name="garden" />{t.plaza.enter}<Icon name="arrowRight" /></a>
        </section>
        <GardenWorks runtime={runtime} impressionsActive={impressionsActive} />
      </div>
    </div>
  </div>
}

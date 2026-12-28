import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useAdultSettings } from '../hooks/useAdultSettings'
import { useAwaitingFeedback } from '../hooks/useAwaitingFeedback'
import { useRecentFilter } from '../hooks/useRecentFilter'
import { documentLanguages, LanguageContext, useMessages } from '../i18n'
import { listedProjects } from '../lib/adultContent'
import { createImpressionObserver } from '../lib/impressions'
import { getPreviousVisit, isNewSinceVisit } from '../lib/lastVisit'
import { PURPOSES } from '../lib/launcher/appGuide'
import type { Purpose } from '../lib/launcher/appGuide'
import { catalogEntries, filterEntries, sortByTitle, tcEntries } from '../lib/launcher/discover'
import { searchProjects } from '../lib/projectSearch'
import type { Runtime } from '../lib/runtime'
import { isWaitingForPeers, RecentSyncStatus } from './EmptyCatalog'
import { Icon } from './Icon'
import { MeetupNote } from './MeetupNote'
import { AwaitingFeedbackHint } from './AwaitingFeedback'
import { SealedWaiting } from './Sealed'
import { ProjectKindTabs } from './ProjectKindTabs'
import type { KindFilter } from './ProjectKindTabs'
import { WorkEntryCard } from './WorkEntryCard'

export function WorksPage({ runtime, failed = false, initialSearch, impressionsActive }: {
  runtime?: Runtime; failed?: boolean; initialSearch?: string; impressionsActive: boolean
}) {
  const t = useMessages()
  const language = useContext(LanguageContext)
  const locale = documentLanguages[language]
  const [query, setQuery] = useState(() => {
    const params = new URLSearchParams(initialSearch)
    return params.get('q') ?? params.get('query') ?? params.get('search') ?? params.get('tag') ?? ''
  })
  const [kind, setKind] = useState<KindFilter>('all')
  const [purpose, setPurpose] = useState<Purpose>()
  const [withoutAi, setWithoutAi] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const adult = useAdultSettings()
  const projects = runtime?.getCatalog().projects
  const visible = useMemo(() => projects ? listedProjects(projects.values(), adult) : [], [projects, adult])
  const { recent, recentAt, setRecent } = useRecentFilter(visible)
  const awaiting = useAwaitingFeedback(runtime, visible, recentAt)
  const lastVisit = getPreviousVisit()
  const newProjects = useMemo(() => new Set(visible.filter(project => isNewSinceVisit(project.createdAt, lastVisit))
    .map(project => project.projectId)), [visible, lastVisit])
  const showNewCount = lastVisit !== undefined && visible.length > 0 && (newProjects.size > 0 || runtime && !isWaitingForPeers(runtime))
  const shown = useMemo(() => {
    const text = query.trim().toLocaleLowerCase(locale)
    // Registry apps have no registration time, so only catalog works can be recent.
    const apps = recentAt !== undefined ? [] : tcEntries(language, t.home.tcApp).filter(entry =>
      !text || [entry.title, entry.description ?? entry.firstRun, entry.device, entry.aiSplit?.without, entry.aiSplit?.with].some(value => value?.toLocaleLowerCase(locale).includes(text)))
    const works = searchProjects(visible, { query, locale, recentAt })
    const entries = [...apps, ...catalogEntries(works, language)]
    return sortByTitle(filterEntries(entries, kind, purpose, withoutAi), language)
  }, [query, locale, language, t.home.tcApp, visible, kind, purpose, withoutAi, recentAt])

  const observer = useRef<ReturnType<typeof createImpressionObserver>>()
  useLayoutEffect(() => {
    if (!runtime) return
    const current = createImpressionObserver(target => {
      const id = target.getAttribute('data-project')
      if (id) runtime.trackProject(id, 'impression')
    })
    observer.current = current
    return () => current.dispose()
  }, [runtime])
  useLayoutEffect(() => {
    observer.current?.setTargets(impressionsActive ? list.current?.querySelectorAll('[data-project]') ?? [] : [])
  }, [runtime, shown, impressionsActive])

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== '/' || !impressionsActive || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey
        || document.querySelector('dialog[open]') || event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return
      event.preventDefault()
      search.current?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [impressionsActive])

  const noMatches = <p role="status" class="works-empty">{t.home.noMatches}</p>

  return <section class="works-page">
    <h1 class="sr-only">{t.garden.nav.works}</h1>
    <div class="works-search search-field" role="search">
      <Icon name="search" />
      <input ref={search} type="search" aria-label={t.home.search} placeholder={t.home.search}
        value={query} onInput={event => setQuery(event.currentTarget.value)} />
      {query && <button type="button" class="search-clear" aria-label={t.clearSearch}
        onClick={() => { setQuery(''); search.current?.focus() }}><Icon name="close" /></button>}
    </div>
    <div class="works-filters">
      <ProjectKindTabs value={kind} onChange={setKind} />
      <span class="works-divider" aria-hidden="true" />
      <button type="button" class="works-recent" aria-pressed={recent} onClick={() => setRecent(!recent)}>{t.recentOnly}</button>
      <button type="button" class="works-no-ai" aria-pressed={withoutAi} onClick={() => setWithoutAi(!withoutAi)}>{t.home.withoutAi}</button>
      <span class="works-divider" aria-hidden="true" />
      <div class="works-purposes" role="group" aria-label={t.home.purposeFilter}>
        {PURPOSES.map(value => <button key={value} type="button" data-purpose={value} aria-pressed={purpose === value}
          onClick={() => setPurpose(purpose === value ? undefined : value)}>{t.home.purposes[value]}</button>)}
      </div>
    </div>
    <MeetupNote />
    {withoutAi && <p class="works-hint">{t.home.withoutAiHint}</p>}
    <SealedWaiting runtime={runtime} />
    {recent && (runtime ? <RecentSyncStatus runtime={runtime}>{!shown.length && noMatches}</RecentSyncStatus>
      : <p role="status" class="works-empty">{failed ? t.startupError : t.catalogSyncing}</p>)}
    {recent && <AwaitingFeedbackHint visible={shown.some(entry => awaiting.has(entry.workId))} />}
    {shown.length ? <>
      <span role="status" class="sr-only">{t.results(shown.length)} {showNewCount && t.newWorkCount(newProjects.size)}</span>
      <ul class="works-list" ref={list} aria-label={t.garden.nav.works}>
        {shown.map(entry => <WorkEntryCard key={entry.workId} entry={entry} isNew={newProjects.has(entry.workId)}
          awaitsFeedback={awaiting.has(entry.workId)} />)}
      </ul>
    </> : !recent && noMatches}
  </section>
}

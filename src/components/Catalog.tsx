import type { ComponentChildren } from 'preact'
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { documentLanguages, LanguageContext, useMessages } from '../i18n'
import { useAdultSettings } from '../hooks/useAdultSettings'
import { listedProjects } from '../lib/adultContent'
import { getPreviousVisit, isNewSinceVisit } from '../lib/lastVisit'
import { searchProjects } from '../lib/projectSearch'
import type { GroupView } from '../lib/catalogStore'
import type { Runtime } from '../lib/runtime'
import type { ProjectRecord, StatsMetric } from '../lib/wires'
import { CatalogSyncStatus, EmptyCatalog, isWaitingForPeers } from './EmptyCatalog'
import { EmptyState } from './common'
import { Icon } from './Icon'
import { ProjectGrid } from './ProjectGrid'
import { Select } from './Select'
import { matchesKind, ProjectKindTabs } from './ProjectKindTabs'
import type { KindFilter } from './ProjectKindTabs'

const noTracking = () => {}

export function CatalogPage({ projects, groupFor, trackProject, impressionsActive, label, emptyMessage, emptyActions, runtime, initialSearch, publicCatalog }: {
  projects: ReadonlyMap<string, ProjectRecord>
  groupFor(project: ProjectRecord): GroupView | undefined
  trackProject?(id: string, metric: StatsMetric): void; impressionsActive: boolean; label?: string; emptyMessage?: string; emptyActions?: ComponentChildren
  runtime: Runtime; initialSearch?: string; publicCatalog?: boolean
}) {
  const t = useMessages()
  const locale = documentLanguages[useContext(LanguageContext)]
  const params = new URLSearchParams(initialSearch)
  const [query, setQuery] = useState(() => params.get('q') ?? params.get('query') ?? params.get('search') ?? '')
  const search = useRef<HTMLInputElement>(null)
  const [tag, setTag] = useState(() => params.get('tag') ?? '')
  const [recruitingOnly, setRecruitingOnly] = useState(false)
  const [sort, setSort] = useState<'createdAt' | 'updatedAt'>(() => params.get('sort') === 'createdAt' ? 'createdAt' : 'updatedAt')
  const [kind, setKind] = useState<KindFilter>('all')
  const adult = useAdultSettings()
  const entries = useMemo(() => listedProjects(projects.values(), adult), [projects, adult])
  const lastVisit = publicCatalog ? getPreviousVisit() : undefined
  const newProjects = useMemo(() => lastVisit === undefined ? undefined : new Set(
    entries.filter(project => isNewSinceVisit(project.createdAt, lastVisit)).map(project => project.projectId),
  ), [entries, lastVisit])
  const tags = useMemo(() => [...new Set(entries.flatMap(project => project.tags))].sort((a, b) => a.localeCompare(b, locale)), [entries, locale])
  const tagOptions = useMemo(() => [{ value: '', label: t.allTags }, ...tags.map(value => ({ value, label: value }))], [tags, t.allTags])
  const activeTag = tags.includes(tag) ? tag : ''
  const shown = useMemo(() => searchProjects(entries.filter(project => matchesKind(project, kind)), { query, tag: activeTag, sort, locale, recruitingOnly }),
    [entries, activeTag, query, sort, locale, recruitingOnly, kind])
  const order = useMemo(() => shown.map(project => project.projectId).join(','), [shown])
  const [expanded, setExpanded] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const filterId = useId()
  const active = !!(query.trim() || activeTag || recruitingOnly || sort !== 'updatedAt' || kind !== 'all')
  const catalogEmpty = publicCatalog && entries.length === 0
  // Zero is only meaningful once there is a catalog to count and updates can arrive.
  const showNewCount = !!newProjects && entries.length > 0 && (newProjects.size > 0 || !isWaitingForPeers(runtime))
  const open = expanded
  useLayoutEffect(() => { if (open) search.current?.focus({ preventScroll: true }) }, [open])
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!impressionsActive || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey
        || document.querySelector('dialog[open]')) return
      if (event.key === '/' && !(event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="combobox"]'))) {
        event.preventDefault()
        setExpanded(true)
        if (open) search.current?.focus({ preventScroll: true })
      } else if (event.key === 'Escape' && open && !active) {
        event.preventDefault()
        toggle.current?.focus({ preventScroll: true })
        setExpanded(false)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, active, impressionsActive])

  return <>
    {publicCatalog && entries.length > 0 && <CatalogSyncStatus runtime={runtime} />}
    <div class="catalog-toolbar">
      <ProjectKindTabs value={kind} onChange={setKind} />
      {showNewCount && <span class="muted">{t.newWorkCount(newProjects.size)}</span>}
      {active && !catalogEmpty && <span class="muted">{t.results(shown.length)}</span>}
      <button ref={toggle} type="button" class="icon-button filter-toggle" aria-label={open ? t.hideFilters : t.showFilters}
        data-tooltip={open ? t.hideFilters : t.showFilters} aria-expanded={open} aria-controls={filterId}
        onClick={() => {
          if (open) toggle.current?.focus({ preventScroll: true })
          setExpanded(!open)
        }}><Icon name={open ? 'close' : 'search'} />{active && <span class="nav-dot" aria-hidden="true" />}</button>
    </div>
    <div id={filterId} class="filter-reveal" data-open={open} inert={!open} aria-hidden={!open}>
      <div class="filter-clip">
        <div class="filters" role="search">
          <div class="search-field">
            <Icon name="search" />
            <input ref={search} type="search" aria-label={t.search} placeholder={t.search} value={query}
              onInput={e => setQuery(e.currentTarget.value)} />
            {query && <button type="button" class="search-clear" aria-label={t.clearSearch} data-tooltip={t.clearSearch}
              onClick={() => { setQuery(''); search.current?.focus({ preventScroll: true }) }}><Icon name="close" /></button>}
          </div>
          <Select disabled={!open} ariaLabel={t.tags} value={activeTag} options={tagOptions} onChange={setTag} />
          <Select<'createdAt' | 'updatedAt'> disabled={!open} ariaLabel={t.sort} value={sort} onChange={setSort} options={[
            { value: 'updatedAt', label: t.updatedFirst }, { value: 'createdAt', label: t.createdFirst },
          ]} />
          <label class="check-row recruitment-filter">
            <input type="checkbox" checked={recruitingOnly} onChange={event => setRecruitingOnly(event.currentTarget.checked)} />{t.recruitment.only}
          </label>
        </div>
      </div>
    </div>
    {!catalogEmpty && <span class="sr-only" role="status">{t.results(shown.length)}</span>}
    <ProjectGrid projects={shown} newProjects={newProjects} order={order} label={label ?? t.catalog} groupFor={groupFor}
      trackProject={trackProject || noTracking}
      impressionsActive={impressionsActive} runtime={runtime} />
    {catalogEmpty && <EmptyCatalog runtime={runtime} />}
    {!catalogEmpty && shown.length === 0 && (entries.length === 0
      ? <EmptyState message={emptyMessage ?? t.noProjects}>{emptyActions}</EmptyState>
      : <EmptyState message={t.catalogNoMatches}>
          <button type="button" onClick={() => { setTag(''); setQuery(''); setRecruitingOnly(false); setSort('updatedAt'); setKind('all') }}>{t.clearFilters}</button>
        </EmptyState>)}
  </>
}

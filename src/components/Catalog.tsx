import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { documentLanguages, LanguageContext, useMessages } from '../i18n'
import { searchProjects } from '../lib/projectSearch'
import type { GroupView } from '../lib/catalogStore'
import type { Runtime } from '../lib/runtime'
import type { ProjectRecord, StatsMetric } from '../lib/wires'
import { EmptyState } from './common'
import { Icon } from './Icon'
import { ProjectGrid } from './ProjectGrid'
import { Select } from './Select'

export function CatalogPage({ projects, displayNameFor, avatarFor, groupFor, trackProject, impressionsActive, label, emptyMessage, runtime }: {
  projects: ReadonlyMap<string, ProjectRecord>; displayNameFor(did: string): string | undefined
  avatarFor?(did: string): string | undefined
  groupFor(project: ProjectRecord): GroupView | undefined
  trackProject(id: string, metric: StatsMetric): void; impressionsActive: boolean; label?: string; emptyMessage?: string
  runtime: Runtime
}) {
  const t = useMessages()
  const locale = documentLanguages[useContext(LanguageContext)]
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const [tag, setTag] = useState('')
  const [recruitingOnly, setRecruitingOnly] = useState(false)
  const [sort, setSort] = useState<'createdAt' | 'updatedAt'>('updatedAt')
  const entries = useMemo(() => [...projects.values()], [projects])
  const tags = useMemo(() => [...new Set(entries.flatMap(project => project.tags))].sort((a, b) => a.localeCompare(b, locale)), [entries, locale])
  const tagOptions = useMemo(() => [{ value: '', label: t.allTags }, ...tags.map(value => ({ value, label: value }))], [tags, t.allTags])
  const activeTag = tags.includes(tag) ? tag : ''
  const shown = useMemo(() => searchProjects(entries, { query, tag: activeTag, sort, locale, recruitingOnly }),
    [entries, activeTag, query, sort, locale, recruitingOnly])
  const order = useMemo(() => shown.map(project => project.projectId).join(','), [shown])
  const [expanded, setExpanded] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const filterId = useId()
  const active = !!(query.trim() || activeTag || recruitingOnly || sort !== 'updatedAt')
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
    <div class="catalog-toolbar">
      {active && <span class="muted">{t.results(shown.length)}</span>}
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
    <span class="sr-only" role="status">{t.results(shown.length)}</span>
    <ProjectGrid projects={shown} order={order} label={label ?? t.catalog} displayNameFor={displayNameFor} avatarFor={avatarFor} groupFor={groupFor}
      trackProject={trackProject} impressionsActive={impressionsActive} runtime={runtime} />
    {shown.length === 0 && (entries.length === 0
      ? <EmptyState message={emptyMessage ?? t.noProjects} />
      : <EmptyState message={t.noMatches}>
          <button type="button" onClick={() => { setTag(''); setQuery(''); setRecruitingOnly(false); setSort('updatedAt') }}>{t.clearFilters}</button>
        </EmptyState>)}
  </>
}

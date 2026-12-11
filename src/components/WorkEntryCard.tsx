import { openProjectFromCatalog, personHref } from '../hooks/useHashRoute'
import { useMessages } from '../i18n'
import type { WorkEntry } from '../lib/launcher/discover'
import { HomeToggle } from './AddToHome'
import { Icon } from './Icon'

export function DetailLink({ projectId, title }: { projectId: string; title: string }) {
  const t = useMessages()
  return <a class="home-detail-link" href={`#/p/${projectId}`} aria-label={`${t.home.details}: ${title}`} onClick={event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    openProjectFromCatalog(projectId)
  }}>{t.home.details}</a>
}

/** The same card for TC Apps and catalog works. Launching is a plain link: nothing is counted. */
export function WorkEntryCard({ entry }: { entry: WorkEntry }) {
  const t = useMessages()
  return <li class="home-work" data-work={entry.workId}>
    <h3>{entry.title}</h3>
    <p class="home-work-source">{entry.source}{entry.creator && <> · <a class="home-work-creator" href={personHref(entry.creator.did)}
      aria-label={`${t.home.creatorPage}: ${entry.creator.name}`}>{entry.creator.name}</a></>}</p>
    {(entry.ai || entry.purposes.length > 0) && <p class="home-work-tags">
      {entry.ai && <span class="home-ai" data-ai={entry.ai}>{t.home.ai[entry.ai]}</span>}
      {entry.purposes.map(purpose => <span key={purpose}>{t.home.purposes[purpose]}</span>)}
    </p>}
    {entry.description && <p>{entry.description}</p>}
    {entry.firstRun && <p class="home-first-run"><strong>{t.home.firstRun}</strong> {entry.firstRun}</p>}
    <div class="actions home-work-actions">
      <a class="button primary" href={entry.url} target="_blank" rel="noopener noreferrer" aria-label={`${t.open}: ${entry.title} ${t.opensInNewTab}`}>
        {t.open}<Icon name="external" />
      </a>
      <HomeToggle url={entry.url} title={entry.title} workId={entry.projectId} labelled />
      {entry.projectId && <DetailLink projectId={entry.projectId} title={entry.title} />}
    </div>
  </li>
}

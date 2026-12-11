import { openProjectFromCatalog } from '../hooks/useHashRoute'
import { useMessages } from '../i18n'
import type { WorkEntry } from '../lib/launcher/discover'
import type { createLocalPreferences } from '../lib/localPreferences'
import { HomeToggle } from './AddToHome'
import { Icon } from './Icon'

export type FavoritePreferences = ReturnType<typeof createLocalPreferences>

export function FavoriteButton({ workId, title, preferences }: { workId: string; title: string; preferences: FavoritePreferences }) {
  const t = useMessages()
  const favorite = preferences.getFavorites().has(workId)
  const label = favorite ? t.unfavorite : t.favorite
  return <button type="button" class="reaction-button reaction-favorite" aria-label={`${label}: ${title}`} aria-pressed={favorite}
    data-tooltip={label} onClick={() => preferences.toggleFavorite(workId)}><Icon name="bookmark" /></button>
}

export function DetailLink({ projectId, title }: { projectId: string; title: string }) {
  const t = useMessages()
  return <a class="home-detail-link" href={`#/p/${projectId}`} aria-label={`${t.home.details}: ${title}`} onClick={event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    openProjectFromCatalog(projectId)
  }}>{t.home.details}</a>
}

/** The same card for TC Apps, catalog works and saved links. Launching is a plain link: nothing is counted. */
export function WorkEntryCard({ entry, preferences }: { entry: WorkEntry; preferences: FavoritePreferences }) {
  const t = useMessages()
  return <li class="home-work" data-work={entry.workId}>
    <h3>{entry.title}</h3>
    <p class="home-work-source">{entry.source}</p>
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
      <FavoriteButton workId={entry.workId} title={entry.title} preferences={preferences} />
      {entry.projectId && <DetailLink projectId={entry.projectId} title={entry.title} />}
    </div>
  </li>
}

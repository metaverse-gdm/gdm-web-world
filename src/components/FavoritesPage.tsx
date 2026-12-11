import { useContext } from 'preact/hooks'
import { useFavorites, useHomeState } from '../hooks/useHome'
import { LanguageContext, useMessages } from '../i18n'
import { sortByTitle, urlEntry } from '../lib/launcher/discover'
import { isUrlWorkId } from '../lib/launcher/workId'
import type { Runtime } from '../lib/runtime'
import { validId } from '../lib/wires'
import { CatalogPage } from './Catalog'
import { EmptyState, ErrorText } from './common'
import { WorkEntryCard } from './WorkEntryCard'

/** Catalog works and other addresses, favorited under one set of work IDs. */
export function FavoritesPage({ runtime, failed, impressionsActive }: {
  runtime?: Runtime; failed: boolean; impressionsActive: boolean
}) {
  const t = useMessages()
  const language = useContext(LanguageContext)
  const preferences = useFavorites()
  const { items } = useHomeState()
  const favorites = preferences.getFavorites()
  const ids = [...favorites]
  const hasWorks = ids.some(validId)
  const links = sortByTitle(ids.filter(isUrlWorkId).map(id => urlEntry(id, items, language, t.home.tcApp, t.home.link)), language)

  return <>
    {runtime ? (hasWorks || !links.length) && <CatalogPage personal runtime={runtime}
      projects={new Map([...runtime.getCatalog().projects].filter(([id]) => favorites.has(id)))}
      groupFor={runtime.groupFor} impressionsActive={impressionsActive} label={t.favorites} emptyMessage={t.noFavorites} />
      : hasWorks ? failed ? <ErrorText message={t.startupError} /> : <p class="muted" role="status">{t.home.favoritesPending}</p>
        : !links.length && <EmptyState message={t.noFavorites} />}
    {links.length > 0 && <section class="home-section home-favorite-links" aria-labelledby="favorite-links-title">
      <h2 id="favorite-links-title">{t.home.favoriteLinks}</h2>
      <ul class="home-works">{links.map(entry => <WorkEntryCard key={entry.workId} entry={entry} preferences={preferences} />)}</ul>
    </section>}
  </>
}

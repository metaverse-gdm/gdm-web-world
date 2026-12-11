import { useContext, useState } from 'preact/hooks'
import { useHomeState } from '../hooks/useHome'
import { LanguageContext, useMessages } from '../i18n'
import { PURPOSES } from '../lib/launcher/appGuide'
import type { Purpose } from '../lib/launcher/appGuide'
import { catalogEntries, filterEntries, sortByTitle, tcEntries } from '../lib/launcher/discover'
import { findHomeItem, homeStore } from '../lib/launcher/homeStore'
import { getDisplayName } from '../lib/identity'
import type { Runtime } from '../lib/runtime'
import { Icon } from './Icon'
import { WorkEntryCard } from './WorkEntryCard'

const UNSORTED_SHOWN = 6

export function HomeDiscover({ runtime }: { runtime?: Runtime }) {
  const t = useMessages()
  const language = useContext(LanguageContext)
  const [purpose, setPurpose] = useState<Purpose | 'all'>('all')
  const [withoutAi, setWithoutAi] = useState(false)
  const works = runtime ? sortByTitle(catalogEntries(runtime.getCatalog().projects.values(), language,
    did => getDisplayName(did, runtime) ?? `…${did.slice(-6)}`), language) : []
  const filtering = purpose !== 'all' || withoutAi
  const shown = filterEntries(sortByTitle([...tcEntries(language, t.home.tcApp), ...works], language), purpose, withoutAi)
  // Community works declare no purpose or AI need, and none is guessed: a filter would hide every one of them.
  const unsorted = filtering ? works : []

  return <section class="home-section home-discover" aria-labelledby="home-discover-title">
    <h2 id="home-discover-title">{t.home.discover}</h2>
    <div class="home-chips" role="group" aria-label={t.home.purposeFilter}>
      {(['all', ...PURPOSES] as const).map(value => <button key={value} type="button" class="home-chip" data-purpose={value}
        aria-pressed={purpose === value} onClick={() => setPurpose(value)}>
        {value === 'all' ? t.home.all : t.home.purposes[value]}
      </button>)}
    </div>
    <div class="home-chips" role="group" aria-label={t.home.aiFilter}>
      {[false, true].map(value => <button key={String(value)} type="button" class="home-chip" data-without-ai={String(value)}
        aria-pressed={withoutAi === value} onClick={() => setWithoutAi(value)}>
        {value ? t.home.withoutAi : t.home.anyAi}
      </button>)}
    </div>
    {!runtime && <p class="muted">{t.home.catalogPending}</p>}
    {shown.length ? <ul class="home-works" aria-label={t.home.discover}>
      {shown.map(entry => <WorkEntryCard key={entry.workId} entry={entry} />)}
    </ul> : <p class="empty-state" role="status">{t.home.noMatches}</p>}
    {unsorted.length > 0 && <div class="home-unsorted" role="group" aria-labelledby="home-unsorted-title">
      <h3 id="home-unsorted-title">{t.home.unsortedTitle}</h3>
      <p class="muted">{t.home.unsortedHint(unsorted.length)}</p>
      <ul class="home-works" aria-labelledby="home-unsorted-title">
        {unsorted.slice(0, UNSORTED_SHOWN).map(entry => <WorkEntryCard key={entry.workId} entry={entry} />)}
      </ul>
    </div>}
    {runtime && <p class="home-meet-creators"><a href="#/works">{t.home.meetCreators}</a></p>}
  </section>
}

export function HomeOnboarding({ onClose }: { onClose(): void }) {
  const t = useMessages()
  const language = useContext(LanguageContext)
  const { items } = useHomeState()
  const [picked, setPicked] = useState<Purpose[]>([])
  const suggested = sortByTitle(tcEntries(language, t.home.tcApp), language)
    .filter(entry => entry.purposes.some(purpose => picked.includes(purpose)))

  return <section class="home-section home-onboarding" aria-labelledby="home-onboarding-title">
    <h2 id="home-onboarding-title">{t.home.onboardingTitle}</h2>
    <p>{t.home.onboardingHint}</p>
    <div class="home-chips" role="group" aria-label={t.home.purposeFilter}>
      {PURPOSES.map(purpose => <button key={purpose} type="button" class="home-chip" data-purpose={purpose}
        aria-pressed={picked.includes(purpose)}
        onClick={() => setPicked(picked.includes(purpose) ? picked.filter(value => value !== purpose) : [...picked, purpose])}>
        {t.home.purposes[purpose]}
      </button>)}
    </div>
    <p class="muted home-onboarding-community">{t.home.onboardingCommunity}</p>
    {suggested.length > 0 && <ul class="home-suggestions">
      {suggested.map(entry => {
        const added = !!findHomeItem(items, entry.url)
        return <li key={entry.workId}>
          <span><strong>{entry.title}</strong>{entry.ai && <span class="home-ai" data-ai={entry.ai}>{t.home.ai[entry.ai]}</span>}
            {entry.firstRun && <small>{entry.firstRun}</small>}</span>
          <button type="button" aria-disabled={added} aria-label={`${added ? t.home.onHome : t.home.addToHome}: ${entry.title}`}
            onClick={() => { if (!added) homeStore.add({ url: entry.url, title: entry.title }) }}>
            <Icon name={added ? 'check' : 'plus'} />{added ? t.home.onHome : t.home.add}
          </button>
        </li>
      })}
    </ul>}
    <div class="actions">
      <button type="button" class="home-onboarding-skip" onClick={onClose}>{t.home.skip}</button>
      <button type="button" class="primary home-onboarding-done" onClick={onClose}>{t.home.done}</button>
    </div>
  </section>
}

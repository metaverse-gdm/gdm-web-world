import { useEffect, useLayoutEffect, useState } from 'preact/hooks'
import { featuredAppHref, WORKS_SAMPLE_HEADING_ID, worksSampleHref } from '../hooks/useHashRoute'
import { useMessages } from '../i18n'
import type { Runtime } from '../lib/runtime'
import { reducedMotionQuery } from '../styles/motion'
import { EmptyState } from './common'
import { InfoHint } from './InfoHint'

export const CATALOG_GRACE_MS = 10_000

export function CatalogLoading({ retry, startup = false, offerSample = false }: { retry(): void; startup?: boolean; offerSample?: boolean }) {
  const t = useMessages()
  const [timedOut, setTimedOut] = useState(false)

  useEffect(() => {
    if (timedOut) return
    const timer = setTimeout(() => setTimedOut(true), CATALOG_GRACE_MS)
    return () => clearTimeout(timer)
  }, [timedOut])

  const animate = !timedOut && !window.matchMedia(reducedMotionQuery).matches

  return <>
    <p class={timedOut ? undefined : 'sr-only'} role="status">
      {timedOut ? t.catalogLoadingTimeout : startup ? t.loading : t.catalogConnecting}
    </p>
    {timedOut && <div class="catalog-recovery">
      <button type="button" onClick={() => { setTimedOut(false); retry() }}>{t.connectionNotice.retry}</button>
      {!offerSample && <a href={featuredAppHref('tc-papers')}>{t.catalogSampleLink}</a>}
    </div>}
    {timedOut && offerSample && <p>
      {t.catalogSampleHint} <a href={worksSampleHref} onClick={event => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        const heading = document.getElementById(WORKS_SAMPLE_HEADING_ID)
        if (!heading) return
        event.preventDefault()
        heading.focus({ preventScroll: true })
        heading.scrollIntoView({ block: 'center' })
      }}>{t.catalogSampleLink}</a>
    </p>}
    <ul class={`work-grid catalog-placeholder-grid${animate ? ' catalog-placeholder-grid--animated' : ''}`} aria-hidden="true">
      {Array.from({ length: 6 }, (_, index) => <li key={index}>
        <div class="work-card">
          <div class="work-visual"><div class="thumbnail" /></div>
          <div class="work-content"><span /><span /><span /></div>
        </div>
      </li>)}
    </ul>
  </>
}

export function CatalogSyncStatus({ runtime }: { runtime: Runtime }) {
  const t = useMessages()
  const { status, peers } = runtime.getNetwork()
  return status !== 'joined' || peers === 0
    ? <p class="muted field-label">
      <span role="status">{t.catalogSyncing}</span><InfoHint label={t.catalogSyncHelp}>{t.catalogSyncHint}</InfoHint>
    </p>
    : null
}

export function EmptyCatalog({ runtime, offerSample }: { runtime: Runtime; offerSample?: boolean }) {
  const t = useMessages()
  const vault = runtime.scopeVault
  const [restoreStatus, setRestoreStatus] = useState(() => vault.getView().status)
  const network = runtime.getNetwork()
  // The network exposes connectivity, but no end-of-history signal.
  const waitingForPeers = network.status !== 'joined' || network.peers === 0
  const waitingForVault = restoreStatus === 'searching' || restoreStatus === 'restoring'
    || restoreStatus === 'error' || restoreStatus === 'noProvider'

  useLayoutEffect(() => {
    const unsubscribe = vault.subscribe(view => setRestoreStatus(view.status))
    setRestoreStatus(vault.getView().status)
    return unsubscribe
  }, [vault])

  function retry() {
    if (waitingForPeers) runtime.retryConnection()
    if (waitingForVault) void vault.restoreNow()
  }

  if (waitingForPeers || waitingForVault) return <div class="loading catalog-loading"><CatalogLoading retry={retry} offerSample={offerSample} /></div>

  const approved = runtime.getCatalog().roles.has(runtime.getSelf().id)
  return <EmptyState message={t.catalogNoWorks}>
    {!approved && <p>{t.catalogApprovalHint}</p>}
    <a class="button" href="#/new">{approved ? t.newProject : t.requestAccess}</a>
  </EmptyState>
}

import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useState } from 'preact/hooks'
import { useMessages } from '../i18n'
import type { Runtime } from '../lib/runtime'
import { reducedMotionQuery } from '../styles/motion'
import { EmptyState } from './common'
import { Icon } from './Icon'
import { InfoHint } from './InfoHint'

export const CATALOG_GRACE_MS = 10_000

export function CatalogLoading({ retry, startup = false }: { retry(): void; startup?: boolean }) {
  const t = useMessages()
  const [timedOut, setTimedOut] = useState(false)

  useEffect(() => {
    if (timedOut) return
    const timer = setTimeout(() => setTimedOut(true), CATALOG_GRACE_MS)
    return () => clearTimeout(timer)
  }, [timedOut])

  const animate = !window.matchMedia(reducedMotionQuery).matches

  return <>
    <div class={timedOut ? 'catalog-load-failed' : startup ? 'sr-only' : 'catalog-load-progress'} role="status">
      {timedOut ? <>
        <p><Icon name="connectionLost" /><strong>{t.catalogLoadFailed}</strong></p>
        <p>{t.catalogLoadFailedHint}</p>
      </> : <p>{startup ? t.loading : t.catalogConnecting}</p>}
    </div>
    {timedOut ? <div class="catalog-recovery">
      <button type="button" onClick={() => { setTimedOut(false); retry() }}>{t.connectionNotice.retry}</button>
    </div> : <ul class={`work-grid catalog-placeholder-grid${animate ? ' catalog-placeholder-grid--animated' : ''}`} aria-hidden="true">
      {Array.from({ length: 6 }, (_, index) => <li key={index}>
        <div class="work-card">
          <div class="work-visual"><div class="thumbnail" /></div>
          <div class="work-content"><span /><span /><span /></div>
        </div>
      </li>)}
    </ul>}
  </>
}

/** The network exposes connectivity, but no end-of-history signal. */
export function isWaitingForPeers(runtime: Runtime) {
  const { status, peers } = runtime.getNetwork()
  return status !== 'joined' || peers === 0
}

function CatalogSyncing() {
  const t = useMessages()
  return <p class="muted field-label">
    <span role="status">{t.catalogSyncing}</span><InfoHint label={t.catalogSyncHelp}>{t.catalogSyncHint}</InfoHint>
  </p>
}

export function CatalogSyncStatus({ runtime }: { runtime: Runtime }) {
  return isWaitingForPeers(runtime) ? <CatalogSyncing /> : null
}

/** Whether the catalog may still be arriving from peers or from the vault restore. */
export function useCatalogWaiting(runtime: Runtime | undefined) {
  const vault = runtime?.scopeVault
  const [restoreStatus, setRestoreStatus] = useState(() => vault?.getView().status)
  const waitingForPeers = !runtime || isWaitingForPeers(runtime)
  const waitingForVault = restoreStatus === 'searching' || restoreStatus === 'restoring'
    || restoreStatus === 'error' || restoreStatus === 'noProvider'

  useLayoutEffect(() => {
    if (!vault) return
    const unsubscribe = vault.subscribe(view => setRestoreStatus(view.status))
    setRestoreStatus(vault.getView().status)
    return unsubscribe
  }, [vault])

  return { waitingForPeers, waitingForVault, restoring: restoreStatus === 'searching' || restoreStatus === 'restoring' }
}

/** For a list narrowed to recent works: says when more may still arrive, so that an empty list is not taken as final. */
export function RecentSyncStatus({ runtime, children }: { runtime: Runtime; children?: ComponentChildren }) {
  const { waitingForPeers, waitingForVault, restoring } = useCatalogWaiting(runtime)
  const nothingYet = runtime.getCatalog().projects.size === 0
  return waitingForPeers || restoring || nothingYet && waitingForVault ? <CatalogSyncing /> : <>{children}</>
}

export function EmptyCatalog({ runtime }: { runtime: Runtime }) {
  const t = useMessages()
  const { waitingForPeers, waitingForVault } = useCatalogWaiting(runtime)

  function retry() {
    if (waitingForPeers) runtime.retryConnection()
    if (waitingForVault) void runtime.scopeVault.restoreNow()
  }

  if (waitingForPeers || waitingForVault) return <div class="loading catalog-loading"><CatalogLoading retry={retry} /></div>

  const approved = runtime.getCatalog().roles.has(runtime.getSelf().id)
  return <EmptyState message={t.catalogNoWorks}>
    {!approved && <p>{t.catalogApprovalHint}</p>}
    <a class="button" href="#/new">{approved ? t.newProject : t.requestAccess}</a>
  </EmptyState>
}

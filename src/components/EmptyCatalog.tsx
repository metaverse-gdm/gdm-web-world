import { useEffect, useLayoutEffect, useState } from 'preact/hooks'
import { useMessages } from '../i18n'
import type { Runtime } from '../lib/runtime'
import { EmptyState } from './common'

const CATALOG_GRACE_MS = 10_000

export function CatalogLoading({ retry, startup = false }: { retry(): void; startup?: boolean }) {
  const t = useMessages()
  const [timedOut, setTimedOut] = useState(false)

  useEffect(() => {
    if (timedOut) return
    const timer = setTimeout(() => setTimedOut(true), CATALOG_GRACE_MS)
    return () => clearTimeout(timer)
  }, [timedOut])

  return <>
    <p role="status">
      {!startup && !timedOut && <span class="catalog-spinner" aria-hidden="true" />}
      {timedOut ? t.catalogLoadingTimeout : startup ? t.loading : t.catalogConnecting}
    </p>
    {timedOut && <div class="catalog-recovery">
      <button type="button" onClick={() => { setTimedOut(false); retry() }}>{t.connectionNotice.retry}</button>
      <a href="https://github.com/metaverse-gdm/gdm-web-world#readme">{t.catalogConnectionHelp}</a>
    </div>}
  </>
}

export function CatalogSyncStatus({ runtime }: { runtime: Runtime }) {
  const t = useMessages()
  const { status, peers } = runtime.getNetwork()
  return status !== 'joined' || peers === 0
    ? <p class="muted" role="status">{t.catalogSyncing}</p>
    : null
}

export function EmptyCatalog({ runtime }: { runtime: Runtime }) {
  const t = useMessages()
  const vault = runtime.scopeVault
  const [restoreStatus, setRestoreStatus] = useState(() => vault.getView().status)
  const network = runtime.getNetwork()
  // The network exposes connectivity, but no end-of-history signal.
  const waiting = network.status !== 'joined' || network.peers === 0
    || restoreStatus === 'searching' || restoreStatus === 'restoring' || restoreStatus === 'error'

  useLayoutEffect(() => {
    const unsubscribe = vault.subscribe(view => setRestoreStatus(view.status))
    setRestoreStatus(vault.getView().status)
    return unsubscribe
  }, [vault])

  if (waiting) return <div class="loading"><CatalogLoading retry={runtime.retryConnection} /></div>

  const approved = runtime.getCatalog().roles.has(runtime.getSelf().id)
  return <EmptyState message={t.catalogNoWorks}>
    {!approved && <p>{t.catalogApprovalHint}</p>}
    <a class="button" href="#/new">{approved ? t.newProject : t.requestAccess}</a>
  </EmptyState>
}

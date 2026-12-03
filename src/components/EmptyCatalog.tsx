import { useEffect, useLayoutEffect, useState } from 'preact/hooks'
import { useMessages } from '../i18n'
import type { Runtime } from '../lib/runtime'
import { EmptyState } from './common'

export function EmptyCatalog({ runtime }: { runtime: Runtime }) {
  const t = useMessages()
  const vault = runtime.scopeVault
  const [restoreStatus, setRestoreStatus] = useState(() => vault.getView().status)
  const [timedOut, setTimedOut] = useState(false)
  const network = runtime.getNetwork()
  // The network exposes connectivity, but no end-of-history signal.
  const waiting = network.status !== 'joined' || network.peers === 0
    || restoreStatus === 'searching' || restoreStatus === 'restoring' || restoreStatus === 'error'

  useLayoutEffect(() => {
    const unsubscribe = vault.subscribe(view => setRestoreStatus(view.status))
    setRestoreStatus(vault.getView().status)
    return unsubscribe
  }, [vault])

  useEffect(() => {
    if (!waiting || timedOut) return
    const timer = setTimeout(() => setTimedOut(true), 15_000)
    return () => clearTimeout(timer)
  }, [waiting, timedOut])

  if (waiting) return <p class="loading" role="status">
    {!timedOut && <span class="catalog-spinner" aria-hidden="true" />}
    {timedOut ? t.catalogLoadingTimeout : t.catalogConnecting}
  </p>

  const approved = runtime.getCatalog().roles.has(runtime.getSelf().id)
  return <EmptyState message={t.catalogNoWorks}>
    {!approved && <p>{t.catalogApprovalHint}</p>}
    <a class="button" href="#/new">{approved ? t.newProject : t.requestAccess}</a>
  </EmptyState>
}

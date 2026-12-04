import { useEffect, useState } from 'preact/hooks'
import { useMessages } from '../i18n'
import type { NetworkView } from '../lib/network'
import { Icon } from './Icon'

export const CONNECTION_GRACE_MS = 8000
const RECOVERY_NOTICE_MS = 3000

export function ConnectionNotice({ status, failed = false, retryExhausted = false, retry = () => window.location.reload() }: {
  status?: NetworkView['status']; failed?: boolean; retryExhausted?: boolean; retry?: () => void
}) {
  const t = useMessages()
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    update()
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])

  // Ignore the initial join, but keep one outage across subsequent offline/joining retries.
  const [hasOutcome, setHasOutcome] = useState(false)
  if (!hasOutcome && (!online || status === 'joined' || status === 'offline')) setHasOutcome(true)
  const unavailable = !online || status === 'offline' || (hasOutcome && status !== 'joined')
  const [previousUnavailable, setPreviousUnavailable] = useState(unavailable)
  const [notice, setNotice] = useState<'lost' | 'restored'>()
  if (unavailable !== previousUnavailable) {
    setPreviousUnavailable(unavailable)
    setNotice(!unavailable && notice === 'lost' ? 'restored' : undefined)
  }

  useEffect(() => {
    if (failed) return
    if (unavailable && !notice) {
      const timer = window.setTimeout(() => setNotice('lost'), CONNECTION_GRACE_MS)
      return () => window.clearTimeout(timer)
    }
    if (!unavailable && notice === 'restored') {
      const timer = window.setTimeout(() => setNotice(undefined), RECOVERY_NOTICE_MS)
      return () => window.clearTimeout(timer)
    }
  }, [failed, unavailable, notice])

  const message = failed ? (!online ? t.offline : t.connectionNotice.startupFailed)
    : retryExhausted ? t.offline
      : notice === 'lost' ? (online ? t.connectionNotice.reconnecting : t.offline)
      : notice === 'restored' ? t.connectionNotice.restored : undefined
  return <div role="status" aria-live="polite" aria-atomic="true">
    {message && <div class="toast connection-toast">
      <Icon name={notice === 'restored' && !failed ? 'check' : 'connectionLost'} />
      <span>{message}</span>
      {(failed || retryExhausted) && <button type="button" onClick={() => retry()}>{t.connectionNotice.retry}</button>}
    </div>}
  </div>
}

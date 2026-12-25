import { useLayoutEffect, useState } from 'preact/hooks'
import { useMessages } from '../i18n'
import { sealedState } from '../lib/catalogStore'
import type { Runtime } from '../lib/runtime'
import { CATALOG_GRACE_MS } from './EmptyCatalog'

/** Stands in for a work that has not synced, cannot be read by this viewer, or does not exist. */
export function ProjectPending({ projectId, runtime, active = true, failed = false, titleId }: {
  projectId: string; runtime?: Runtime; active?: boolean; failed?: boolean; titleId?: string
}) {
  const t = useMessages()
  const [timedOut, setTimedOut] = useState(false)
  const sealed = runtime && sealedState(runtime.getCatalog(), projectId, runtime.getSelf().id)
  const waiting = active && !!runtime && !failed
  useLayoutEffect(() => {
    if (!waiting) return
    setTimedOut(false)
    const timer = setTimeout(() => setTimedOut(true), CATALOG_GRACE_MS)
    return () => clearTimeout(timer)
  }, [waiting])
  return <>
    <p id={titleId} role={failed ? 'alert' : 'status'}>
      {failed ? t.startupError : sealed ? t.visibility[sealed === 'waiting' ? 'waitingHint' : 'restricted'] : timedOut ? t.missingProject : t.findingProject}
    </p>
    {!failed && (timedOut || sealed) && <div class="catalog-recovery">
      <a href="#/works">{t.exploreWorks}</a>
      <a href="#/">{t.plaza.back}</a>
    </div>}
  </>
}

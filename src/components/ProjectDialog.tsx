import { useContext, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { closeProjectRoute, readRoute } from '../hooks/useHashRoute'
import { useMessages } from '../i18n'
import type { Runtime } from '../lib/runtime'
import type { ProjectRecord } from '../lib/wires'
import { CATALOG_GRACE_MS } from './EmptyCatalog'
import { FeaturedApps } from './FeaturedApps'
import { Icon } from './Icon'
import { ProjectDetail } from './ProjectDetail'
import { SoundToggle } from './SoundToggle'
import type { SoundControl } from './SoundToggle'
import { ToastContext } from './Toast'

export function ProjectDialog({ projectId, project, active, runtime, failed, retryIdentity, onExit, sound }: {
  projectId: string; project?: ProjectRecord; active: boolean; runtime?: Runtime; failed: boolean;
  retryIdentity?(): void; onExit(): void; sound?: SoundControl
}) {
  const t = useMessages()
  const showToast = useContext(ToastContext)
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const backdropPressed = useRef(false)
  const navigationPending = useRef(false)
  const [timedOut, setTimedOut] = useState(false)
  const waiting = active && !!runtime && !project && !failed
  useLayoutEffect(() => {
    if (!waiting) return
    setTimedOut(false)
    const timer = setTimeout(() => setTimedOut(true), CATALOG_GRACE_MS)
    return () => clearTimeout(timer)
  }, [waiting])

  useLayoutEffect(() => {
    const element = dialog.current!
    const opener = document.activeElement
    element.showModal()
    return () => {
      element.close()
      if (opener instanceof HTMLAnchorElement && opener.matches('.card-title') && opener.isConnected
        && ['catalog', 'person', 'group', 'tag', 'favorites'].includes(readRoute(location.hash).page)) opener.focus({ preventScroll: true })
    }
  }, [])

  const shownId = project?.projectId
  useLayoutEffect(() => {
    if (active && shownId) runtime?.trackProject(shownId, 'detail')
  }, [active, shownId, runtime])

  useLayoutEffect(() => {
    if (active) return
    navigationPending.current = false
    const animations = dialog.current?.getAnimations?.() ?? []
    let canceled = false
    void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
      if (!canceled) onExit()
    })
    return () => { canceled = true }
  }, [active, onExit])

  function dismiss() {
    if (!active || navigationPending.current) return
    navigationPending.current = true
    closeProjectRoute(projectId)
  }

  async function shareProject(title: string) {
    const target = dialog.current
    if (!active || !target) return
    const url = new URL(`#/p/${projectId}`, location.href).href
    if (navigator.share) {
      try {
        await navigator.share({ title, url })
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          showToast({ message: t.shareFailed, kind: 'alert', target })
        }
      }
      return
    }
    try {
      await navigator.clipboard.writeText(url)
      showToast({ message: t.copied, kind: 'status', target })
    } catch {
      showToast({ message: t.copyFailed, kind: 'alert', target })
    }
  }

  return <dialog ref={dialog} class="project-dialog" aria-labelledby={titleId} data-leaving={!active} data-has-sound={!!sound}
    onPointerDownCapture={event => { backdropPressed.current = event.target === event.currentTarget }}
    onPointerCancel={() => { backdropPressed.current = false }}
    onClick={event => {
      const pressed = backdropPressed.current
      backdropPressed.current = false
      if (pressed && event.target === event.currentTarget) dismiss()
    }}
    onCancel={event => {
      if (event.target !== event.currentTarget) return
      event.preventDefault()
      dismiss()
    }}>
    <div class="project-dialog-panel">
      <div class="project-dialog-controls">
        {sound && <SoundToggle {...sound} />}
        {project && <button type="button" class="icon-button" aria-label={t.share} title={t.share}
          onClick={() => void shareProject(project.title)}><Icon name="share" /></button>}
        <button type="button" class="icon-button" aria-label={t.close} autoFocus onClick={dismiss}><Icon name="close" /></button>
      </div>
      {runtime && project
        ? <ProjectDetail project={project} runtime={runtime} variant="modal" titleId={titleId} onDeleted={dismiss} />
        : <div class="project-dialog-message">
            <p id={titleId} role={failed ? 'alert' : 'status'}>
              {retryIdentity ? t.sharedIdentityUnavailable : failed ? t.startupError : timedOut ? t.missingProject : t.findingProject}
            </p>
            {retryIdentity && <button type="button" onClick={retryIdentity}>{t.connectionNotice.retry}</button>}
            {!failed && timedOut && <div class="catalog-recovery">
              <a href="#/works">{t.exploreWorks}</a>
              <a href="#/">{t.plaza.back}</a>
            </div>}
          </div>}
      <FeaturedApps />
    </div>
  </dialog>
}

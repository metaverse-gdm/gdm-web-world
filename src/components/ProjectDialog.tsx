import { useContext, useId, useLayoutEffect, useRef } from 'preact/hooks'
import { closeProjectRoute, readRoute } from '../hooks/useHashRoute'
import { useMessages } from '../i18n'
import { isRecentWork } from '../lib/projectSearch'
import type { Runtime } from '../lib/runtime'
import type { ProjectRecord } from '../lib/wires'
import { personId } from '../lib/wires'
import { Icon } from './Icon'
import { ProjectDetail } from './ProjectDetail'
import { ProjectPending } from './ProjectPending'
import { SoundToggle } from './SoundToggle'
import type { SoundControl } from './SoundToggle'
import { ToastContext } from './Toast'

export function ProjectDialog({ projectId, project, active, runtime, failed, onExit, sound, personal = false,
  invitesFeedback = false, onInviteClose }: {
  projectId: string; project?: ProjectRecord; active: boolean; runtime?: Runtime; failed: boolean;
  onExit(): void; sound?: SoundControl; personal?: boolean
  /** The viewer has just posted this work. */
  invitesFeedback?: boolean; onInviteClose?(): void
}) {
  const t = useMessages()
  const showToast = useContext(ToastContext)
  const titleId = useId()
  const inviteTitleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const shareButton = useRef<HTMLButtonElement>(null)
  const backdropPressed = useRef(false)
  const navigationPending = useRef(false)

  useLayoutEffect(() => {
    const element = dialog.current!
    const opener = document.activeElement
    element.showModal()
    return () => {
      element.close()
      if (opener instanceof HTMLAnchorElement && opener.matches('.card-title, .home-detail-link') && opener.isConnected
        && ['catalog', 'person', 'group', 'tag', 'home'].includes(readRoute(location.hash).page)) opener.focus({ preventScroll: true })
    }
  }, [])

  const shownId = project?.projectId
  useLayoutEffect(() => {
    if (active && shownId && !personal) runtime?.trackProject(shownId, 'detail')
  }, [active, shownId, runtime, personal])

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

  const isAuthor = !!project && personId(project) === runtime?.getSelf().id

  async function shareProject({ title, createdAt, reviewQuestion }: ProjectRecord) {
    const target = dialog.current
    if (!active || !target) return
    // Authors ask for feedback only while the work is new; everyone else shares just the link.
    const text = isAuthor && isRecentWork({ createdAt }, Date.now())
      ? [t.feedbackRequest.text, ...(reviewQuestion ? [t.feedbackRequest.question(reviewQuestion)] : [])].join('\n')
      : undefined
    const url = new URL(`#/p/${projectId}`, location.href).href
    if (navigator.share) {
      try {
        await navigator.share({ title, ...(text ? { text } : {}), url })
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          showToast({ message: t.shareFailed, kind: 'alert', target })
        }
      }
      return
    }
    try {
      await navigator.clipboard.writeText(text ? `${text}\n${url}` : url)
      showToast({ message: t.copied, kind: 'status', target })
    } catch {
      showToast({ message: t.copyFailed, kind: 'alert', target })
    }
  }

  const invite = invitesFeedback && project && isAuthor
    && <aside class="feedback-invite" aria-labelledby={inviteTitleId}>
      <div>
        <p id={inviteTitleId}><strong>{t.feedbackInvite.title}</strong></p>
        <p>{project.visibility ? t.visibility.readers[project.visibility] : t.feedbackInvite.hint}</p>
      </div>
      <div class="actions">
        <button type="button" class="primary" onClick={() => void shareProject(project)}><Icon name="share" />{t.feedbackInvite.share}</button>
        <button type="button" onClick={() => {
          shareButton.current?.focus({ preventScroll: true })
          onInviteClose?.()
        }}>{t.feedbackInvite.dismiss}</button>
      </div>
    </aside>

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
        {project && <button ref={shareButton} type="button" class="icon-button" aria-label={t.share} title={t.share}
          onClick={() => void shareProject(project)}><Icon name="share" /></button>}
        <button type="button" class="icon-button" aria-label={t.close} autoFocus onClick={dismiss}><Icon name="close" /></button>
      </div>
      {runtime && project
        ? <ProjectDetail project={project} runtime={runtime} personal={personal} variant="modal" titleId={titleId} notice={invite} onDeleted={dismiss} />
        : <div class="project-dialog-message">
            <ProjectPending projectId={projectId} runtime={runtime} active={active} failed={failed} titleId={titleId} />
          </div>}
    </div>
  </dialog>
}

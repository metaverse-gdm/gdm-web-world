import { useContext, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren, JSX } from 'preact'
import { personHref, tagHref } from '../hooks/useHashRoute'
import { useMessages } from '../i18n'
import { isMistlSite, MISTL_RELEASES_URL } from '../lib/mistlSite'
import { Icon } from './Icon'
import { Avatar } from './Avatar'
import { InfoHint } from './InfoHint'
import { ToastContext } from './Toast'
import { ProfileLinks } from './ProfileLinks'
import type { ProfileLink } from '../lib/identity'
import { splitCardTags } from '../lib/cardTags'

export function DateText({ at, dateOnly = false }: { at: number; dateOnly?: boolean }) {
  const iso = new Date(at).toISOString()
  const day = iso.slice(0, 10)
  return <time dateTime={dateOnly ? day : iso}>{day.replaceAll('-', '.')}</time>
}

function PersonDid({ did, delegated, short = false }: { did: string; delegated: boolean; short?: boolean }) {
  return <span class="person-did"><code>{short
    ? <><span class="did-prefix">{did.slice(0, 15)}</span><span>…{did.slice(-6)}</span></>
    : did}</code>
    {delegated && <span class="mistl-badge">mistl</span>}
  </span>
}

export function CopyDid({ did, delegated = false, compact = false }: { did: string; delegated?: boolean; compact?: boolean }) {
  const t = useMessages()
  const showToast = useContext(ToastContext)
  async function copy() {
    try {
      await navigator.clipboard.writeText(did)
      showToast({ message: t.copied, kind: 'status' })
    } catch {
      showToast({ message: t.copyFailed, kind: 'alert' })
    }
  }
  return <button type="button" class={`identity${compact ? ' identity--compact' : ''}`} data-tooltip={compact ? did : t.copyDid}
    aria-label={`${t.copyDid} ${did}`} onClick={() => { void copy() }}>
    <PersonDid did={did} delegated={delegated} short={compact} /><Icon name="copy" />
  </button>
}

export function PersonName({ did, name, imageCid, links, legacyImage }: { did: string; name?: string; imageCid?: string; links?: ProfileLink[]; legacyImage?: boolean }) {
  const t = useMessages()
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)

  useLayoutEffect(() => {
    if (!open || !trigger.current || !popup.current) return
    const button = trigger.current
    const panel = popup.current
    function place() {
      const rect = button.getBoundingClientRect()
      const { clientWidth, clientHeight } = document.documentElement
      const left = Math.max(12, Math.min(rect.left, clientWidth - panel.offsetWidth - 12))
      panel.style.left = `${left - rect.left}px`
      panel.dataset.placement = clientHeight - rect.bottom < panel.offsetHeight + 12 && rect.top > clientHeight - rect.bottom
        ? 'above' : 'below'
    }
    function close(restoreFocus: boolean) {
      setOpen(false)
      if (restoreFocus) button.focus({ preventScroll: true })
    }
    function dismissOutside(event: MouseEvent) {
      if (!(event.target instanceof Node) || button.contains(event.target) || panel.contains(event.target)) return
      close(document.activeElement === document.body || panel.contains(document.activeElement))
    }
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      close(true)
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    document.addEventListener('click', dismissOutside, true)
    document.addEventListener('keydown', dismissOnEscape)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      document.removeEventListener('click', dismissOutside, true)
      document.removeEventListener('keydown', dismissOnEscape)
    }
  }, [open, did])

  return <span class="person-name" onFocusOut={event => {
    if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }}>
    <button ref={trigger} type="button" class="person-name-trigger" aria-expanded={open} aria-controls={id}
      aria-label={t.viewDid(name ?? `${did.slice(0, 15)}…${did.slice(-6)}`)}
      onClick={() => {
        trigger.current?.focus({ preventScroll: true })
        setOpen(!open)
      }}>
      <Avatar cid={imageCid} legacyImage={legacyImage} />{name ? <bdi class="person-name-label">{name}</bdi> : <PersonDid did={did} short delegated={false} />}
    </button>
    <span ref={popup} id={id} class="person-name-popup" aria-hidden={!open} inert={!open} data-open={open}>
      <ProfileLinks links={links} compact />
      <a class="person-page-link" href={personHref(did)} onClick={() => setOpen(false)}>
        <Icon name="user" />{t.personPage}
      </a>
    </span>
  </span>
}

/** A person's name that opens their page, for places where browsing their work is the likely intent. */
export function AuthorLink({ did, name, imageCid, link = true, legacyImage }: { did: string; name?: string; imageCid?: string; link?: boolean; legacyImage?: boolean }) {
  const t = useMessages()
  const Element = link ? 'a' : 'span'
  return <span class="person-name">
    <Element class="person-name-trigger author-link" href={link ? personHref(did) : undefined}
      aria-label={link ? t.viewPerson(name ?? `${did.slice(0, 15)}…${did.slice(-6)}`) : undefined}>
      <Avatar cid={imageCid} legacyImage={legacyImage} />{name ? <bdi class="person-name-label">{name}</bdi> : <PersonDid did={did} short delegated={false} />}
    </Element>
  </span>
}

export function Tags({ tags, link = true, compact = false }: { tags: string[]; link?: boolean; compact?: boolean }) {
  const t = useMessages()
  const row = useRef<HTMLUListElement>(null)
  const [budget, setBudget] = useState(26)
  const hasTags = tags.length > 0
  useLayoutEffect(() => {
    if (!compact || !hasTags || !row.current || typeof ResizeObserver !== 'function') return
    // The row's width is set by its parent, not its children. Observe only
    // that width and estimate chip sizes without measuring every tag.
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setBudget(Math.floor(entry.contentRect.width / 6))
    })
    observer.observe(row.current)
    return () => observer.disconnect()
  }, [compact, hasTags])
  const { visible, hidden } = compact ? splitCardTags(tags, budget) : { visible: tags, hidden: [] }
  return hasTags && <ul ref={row} class={`work-tags${compact ? ' work-tags--compact' : ''}`} aria-label={t.tags}>
    {visible.map(tag => <li key={tag} title={compact ? tag : undefined}>{link
      ? <a href={tagHref(tag)} onClick={event => event.stopPropagation()}>{tag}</a>
      : <span>{tag}</span>}</li>)}
    {!!hidden.length && <li class="work-tags-more" title={hidden.join(', ')} aria-label={hidden.join(', ')}><span>+{hidden.length}</span></li>}
  </ul>
}

export function ExternalLink({ href, primary = false, children, onOpen, className, externalIcon = true, inert = false }: {
  href: string; primary?: boolean; children: ComponentChildren; onOpen?(): void
  className?: string; externalIcon?: boolean; inert?: boolean
}) {
  const t = useMessages()
  const track = (event: JSX.TargetedMouseEvent<HTMLAnchorElement>) => {
    if (inert) event.preventDefault()
    else if (!event.defaultPrevented && (event.type === 'auxclick' ? event.button === 1 : event.button === 0)) onOpen?.()
  }
  return <a class={className ?? `button${primary ? ' primary' : ''}`} href={href} target="_blank" rel="noopener noreferrer" inert={inert}
    onClick={track} onAuxClick={track}>
    {children}{externalIcon && <Icon name="external" />}<span class="sr-only">{t.opensInNewTab}</span>
  </a>
}

/** Shown under a work whose URL is a mistl-hosted site (opens only where mistl runs). */
export function MistlNote({ url, compact = false }: { url?: string; compact?: boolean }) {
  const t = useMessages()
  if (!isMistlSite(url)) return null
  if (compact) return <span class="mistl-note mistl-note--compact"><InfoHint>{t.mistlRequiredHelp}{' '}
    <a href={MISTL_RELEASES_URL} target="_blank" rel="noopener noreferrer">{t.getMistl}</a></InfoHint></span>
  return <p class="muted mistl-note">{t.mistlRequired}{' '}
    <a href={MISTL_RELEASES_URL} target="_blank" rel="noopener noreferrer" onClick={event => event.stopPropagation()}>{t.getMistl}</a>{' '}
    <InfoHint>{t.mistlRequiredHelp}</InfoHint></p>
}

export function BackLink({ href = '#/', label }: { href?: string; label?: string }) {
  const t = useMessages()
  return <a class="back-link" href={href}><Icon name="back" />{label ?? t.back}</a>
}

export function EmptyState({ message, children }: { message: string; children?: ComponentChildren }) {
  return <div class="empty-state"><p>{message}</p>{children}</div>
}

export function EmptyWorksActions({ canPost = false }: { canPost?: boolean }) {
  const t = useMessages()
  return <div class="actions">
    {canPost && <a class="button primary" href="#/new">{t.newProject}</a>}
    <a class="button" href="#/works">{t.garden.seeWorks}</a>
  </div>
}

export function ErrorText({ message }: { message: string }) {
  return message ? <p class="error" role="alert">{message}</p> : null
}

/** Shown when neither storage on this device kept what the member just sent. */
export function SaveWarning({ message, busy, onRetry }: { message: string; busy: boolean; onRetry(): void }) {
  const t = useMessages()
  return <div class="error save-warning">
    <p role="alert">{message}</p>
    <button type="button" aria-disabled={busy} onClick={() => { if (!busy) onRetry() }}>{t.localSave.retry}</button>
  </div>
}

export function ConfirmDialog({ message, confirm, opener, onClose, children, confirmClass = 'danger', cancelLabel, className = '' }: {
  message: string; confirm: string; opener?: HTMLElement; onClose(accepted: boolean): void
  children?: ComponentChildren; confirmClass?: string; cancelLabel?: string; className?: string
}) {
  const t = useMessages()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const returnFocus = useRef<HTMLElement>()
  const settled = useRef(false)
  useLayoutEffect(() => {
    const element = dialog.current
    settled.current = false
    returnFocus.current = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : undefined)
    element?.showModal()
    return () => {
      settled.current = true
      element?.close()
      if (!opener && returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true })
    }
  }, [opener])

  function complete(accepted: boolean) {
    if (settled.current) return
    settled.current = true
    if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true })
    onClose(accepted)
  }
  return <dialog ref={dialog} class={`confirm-dialog ${className}`} aria-labelledby={titleId}
    onClose={event => { complete(event.currentTarget.returnValue === 'confirm') }}
    onCancel={event => {
      event.preventDefault()
      event.currentTarget.close('cancel')
      complete(false)
    }}>
    <form method="dialog" class="form-stack" onSubmit={event => {
      event.preventDefault()
      const accepted = event.submitter instanceof HTMLButtonElement && event.submitter.value === 'confirm'
      dialog.current?.close(accepted ? 'confirm' : 'cancel')
      // Native close events may be delivered on a later animation frame.
      complete(accepted)
    }}>
      <p id={titleId}>{message}</p>
      {children}
      <div class="actions">
        <button value="cancel" autoFocus>{cancelLabel ?? t.cancel}</button>
        <button class={confirmClass} value="confirm">{confirm}</button>
      </div>
    </form>
  </dialog>
}

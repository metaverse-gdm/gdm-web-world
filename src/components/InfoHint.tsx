import type { ComponentChildren } from 'preact'
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useMessages } from '../i18n'

export function InfoHint({ children, label }: { children: ComponentChildren; label?: string }) {
  const t = useMessages()
  const id = useId()
  const wrapper = useRef<HTMLSpanElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLSpanElement>(null)
  const suppressFocus = useRef(false)
  const pressingPopup = useRef(false)
  const [open, setOpen] = useState(false)

  function focusTrigger() {
    suppressFocus.current = true
    trigger.current?.focus({ preventScroll: true })
    suppressFocus.current = false
  }

  useLayoutEffect(() => {
    if (!open || !wrapper.current || !popup.current) return
    const anchor = wrapper.current
    const panel = popup.current
    const viewport = window.visualViewport

    function place() {
      const rect = anchor.getBoundingClientRect()
      const x = viewport?.offsetLeft ?? 0
      const y = viewport?.offsetTop ?? 0
      const width = viewport?.width ?? document.documentElement.clientWidth
      const height = viewport?.height ?? document.documentElement.clientHeight
      // The detail and preview dialogs have an additional scrolling viewport.
      const clip = anchor.closest('dialog')?.querySelector('.project-dialog-panel')?.getBoundingClientRect()
      const left = Math.max(x + 12, clip ? clip.left + 12 : x + 12)
      const right = Math.min(x + width - 12, clip ? clip.right - 12 : x + width - 12)
      const top = Math.max(y + 12, clip ? clip.top + 12 : y + 12)
      const bottom = Math.min(y + height - 12, clip ? clip.bottom - 12 : y + height - 12)
      if (rect.height > 0 && (rect.bottom <= top || rect.top >= bottom)) {
        setOpen(false)
        return
      }
      panel.style.width = `${Math.min(280, Math.max(0, right - left))}px`
      panel.style.left = `${Math.max(left, Math.min(rect.left, right - panel.offsetWidth)) - rect.left}px`
      const above = rect.top - top
      const below = bottom - rect.bottom
      const flip = below < panel.scrollHeight + 2 && above > below
      panel.dataset.placement = flip ? 'above' : 'below'
      panel.style.maxHeight = `${Math.max(0, flip ? above : below)}px`
    }

    function dismissOutside(event: Event) {
      if (event.target instanceof Node && !anchor.contains(event.target)) {
        pressingPopup.current = false
        setOpen(false)
      }
    }
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      pressingPopup.current = false
      if (panel.contains(document.activeElement)) focusTrigger()
      setOpen(false)
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    viewport?.addEventListener('resize', place)
    viewport?.addEventListener('scroll', place)
    document.addEventListener('pointerdown', dismissOutside, true)
    document.addEventListener('click', dismissOutside, true)
    document.addEventListener('keydown', dismissOnEscape)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      viewport?.removeEventListener('resize', place)
      viewport?.removeEventListener('scroll', place)
      document.removeEventListener('pointerdown', dismissOutside, true)
      document.removeEventListener('click', dismissOutside, true)
      document.removeEventListener('keydown', dismissOnEscape)
    }
  }, [open])

  return <span ref={wrapper} class="info-hint"
    onPointerEnter={event => { if (event.pointerType === 'mouse') setOpen(true) }}
    onPointerLeave={event => {
      if (event.pointerType === 'mouse' && !event.currentTarget.contains(document.activeElement)) setOpen(false)
    }}
    onFocusOut={event => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
      // Some touch browsers don't focus links on tap; let their click finish.
      if (!event.relatedTarget && pressingPopup.current) return
      setOpen(false)
    }}
    onClick={event => event.stopPropagation()}>
    <button ref={trigger} type="button" class="info-hint-trigger" aria-label={label ?? t.moreInfo}
      aria-expanded={open} aria-controls={id} aria-describedby={open ? id : undefined}
      onPointerDown={event => { event.preventDefault() }}
      onFocus={() => { if (!suppressFocus.current) setOpen(true) }}
      onClick={event => {
        // Don't activate an enclosing label, and avoid focus reopening the hint on tap.
        event.preventDefault()
        focusTrigger()
        setOpen(!open)
      }}><span aria-hidden="true">?</span></button>
    <span ref={popup} id={id} class="info-hint-popup" data-open={open} aria-hidden={!open} inert={!open}
      onPointerDown={() => { pressingPopup.current = true }}
      onPointerCancel={() => { pressingPopup.current = false }}
      onClick={event => {
        pressingPopup.current = false
        // Clicking the explanation itself should not activate a surrounding label.
        if (!(event.target instanceof Element && event.target.closest('a, button, input, select, textarea'))) event.preventDefault()
      }}>{children}</span>
  </span>
}

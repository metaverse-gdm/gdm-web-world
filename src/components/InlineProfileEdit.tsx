import type { ComponentChildren, JSX } from 'preact'
import { useContext, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { actionError, LanguageContext, useMessages } from '../i18n'
import { Icon } from './Icon'
import { InfoHint } from './InfoHint'
import { ToastContext } from './Toast'

/** Serialize field writes so each reads the latest saved profile, not a stale render. */
export function useProfileWrites() {
  const tail = useRef(Promise.resolve())
  return (write: () => Promise<void>) => {
    const next = tail.current.then(write)
    tail.current = next.catch(() => {})
    return next
  }
}

export function useInlineSave() {
  const t = useMessages()
  const language = useContext(LanguageContext)
  const toast = useContext(ToastContext)
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(write: () => Promise<void>, done: () => void) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    toast({ kind: 'status', message: t.profileSaving })
    try {
      await write()
      toast({ kind: 'status', message: t.profileSaved })
      done()
    } catch (reason) {
      setError(actionError(reason, language))
      toast({ kind: 'alert', message: t.profileSaveFailed })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return { busy, pending, error, setError, save }
}

export function EditTrigger({ label, children, onClick, buttonRef, overlay = false }: {
  label: string; children?: ComponentChildren; onClick(): void
  buttonRef?: { current: HTMLButtonElement | null }; overlay?: boolean
}) {
  return <button ref={buttonRef} type="button" class={`inline-edit-trigger${overlay ? ' inline-edit-overlay' : ''}`}
    aria-label={label} onClick={onClick}>
    {children}<span class="inline-edit-pencil"><Icon name="edit" /></span>
  </button>
}

export function InlineTextEdit({ value, label, maxLength, required = false, multiline = false, hint, children, onSave }: {
  value: string; label: string; maxLength: number; required?: boolean; multiline?: boolean; hint?: string
  children: ComponentChildren; onSave(value: string): Promise<void>
}) {
  const t = useMessages()
  const action = useInlineSave()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement | HTMLTextAreaElement>(null)
  const restoreFocus = useRef(false)
  const open = useRef(false)
  const errorId = useId()
  const Wrapper = multiline ? 'div' : 'span'

  useLayoutEffect(() => {
    if (editing) input.current?.focus()
    else if (restoreFocus.current) {
      restoreFocus.current = false
      trigger.current?.focus({ preventScroll: true })
    }
  }, [editing])

  function finish(focus: boolean) {
    open.current = false
    restoreFocus.current = focus
    setEditing(false)
    action.setError('')
  }
  function confirm(focus: boolean) {
    if (!open.current || action.pending.current) return
    const next = (input.current?.value ?? draft).trim()
    if (required && !next) { action.setError(t.requiredField); return }
    if (next.length > maxLength) { action.setError(t.profileTooLong(maxLength)); return }
    if (next === value) { finish(focus); return }
    void action.save(() => onSave(next), () => finish(focus && document.activeElement === input.current))
  }
  function keyDown(event: JSX.TargetedKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if (event.isComposing || action.pending.current) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      finish(true)
    } else if (event.key === 'Enter' && (!multiline || event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      confirm(true)
    }
  }
  const props = {
    'aria-label': label, 'aria-invalid': !!action.error || undefined,
    'aria-describedby': action.error ? errorId : undefined,
    maxLength, required, value: draft, readOnly: action.busy,
    onInput: (event: JSX.TargetedEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setDraft(event.currentTarget.value)
      action.setError('')
    },
    onKeyDown: keyDown,
  }
  return <Wrapper class={`inline-edit-field${multiline ? ' inline-edit-multiline' : ''}`} data-editing={editing}
    onFocusOut={event => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
      confirm(false)
    }}>
    {editing ? <>
      {multiline
        ? <textarea {...props} ref={element => { input.current = element }} rows={6} />
        : <input {...props} ref={element => { input.current = element }} />}
      {hint && <span class="inline-edit-hint"><InfoHint>{hint}{multiline ? ` ${t.profileBioKeys}` : ''}</InfoHint></span>}
      {action.error && <span id={errorId} class="inline-edit-error" role="alert">{action.error}</span>}
      {action.busy && <span class="sr-only" role="status">{t.profileSaving}</span>}
    </> : <>
      <EditTrigger label={t.editField(label)} buttonRef={trigger} overlay={multiline} onClick={() => {
        open.current = true
        setDraft(value)
        setEditing(true)
      }}>{!multiline && children}</EditTrigger>
      {multiline && <div class="inline-edit-markdown">{children}</div>}
    </>}
  </Wrapper>
}

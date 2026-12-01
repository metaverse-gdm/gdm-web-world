import { useContext, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { actionError, LanguageContext, useMessages } from '../i18n'
import type { Runtime } from '../lib/runtime'
import { activityStatus } from '../lib/presence'
import type { ActivityState } from '../lib/presence'
import {
  clearMyStatus, memberStatus, setMyStatus, STATUS_TEXT_MAX, statusExpiries, statusExpiryChoice, statusPresets, statusTextLength,
  useMemberStatus,
} from '../lib/status'
import type { MemberStatus, StatusExpiry, StatusPreset } from '../lib/status'
import { ErrorText } from './common'
import { Icon } from './Icon'
import { InfoHint } from './InfoHint'
import { EditTrigger } from './InlineProfileEdit'
import { ToastContext } from './Toast'

export const statusIcons = {
  developing: 'gamepad', illustrating: 'palette', composing: 'music', playing: 'play', recruiting: 'users', resting: 'moon',
} as const satisfies Record<StatusPreset, string>
export const statusIcon = (status: MemberStatus) => status.preset ? statusIcons[status.preset] : 'chat'

export function useStatusLabel() {
  const t = useMessages()
  return (status: MemberStatus) => status.text ?? (status.preset ? t.status.presets[status.preset] : '')
}

/** Shown in place of the derived activity while an explicit status is active. */
export function StatusBadge({ status, label: override }: { status: MemberStatus; label?: string }) {
  const t = useMessages()
  const preset = status.preset && t.status.presets[status.preset]
  const statusLabel = useStatusLabel()
  const label = override ?? statusLabel(status)
  return <span class="garden-activity member-status" data-status={status.preset ?? 'custom'}
    title={preset && status.text ? `${preset} · ${status.text}` : label}>
    <Icon name={statusIcon(status)} />
    {preset && status.text && <span class="sr-only">{preset}: </span>}<bdi>{label}</bdi>
  </span>
}

export function PresenceStatusBadge({ status, presence }: { status?: MemberStatus; presence?: ActivityState }) {
  const t = useMessages()
  const shown = activityStatus(status, presence)
  return shown ? <StatusBadge status={shown} label={!status && presence ? t.presence[presence.activity] : undefined} /> : null
}

/** The signed-in member's status on their own page, editable via the pencil. */
export function PersonStatus({ did, runtime, editable }: { did: string; runtime: Runtime; editable: boolean }) {
  const t = useMessages()
  const status = useMemberStatus(did, runtime)
  const presence = runtime.getPresence(did)
  const shown = activityStatus(status, presence)
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  if (!editable) return shown ? <div class="person-status"><PresenceStatusBadge status={status} presence={presence} /></div> : null
  return <div class="person-status">
    <EditTrigger label={t.status.edit} buttonRef={trigger} onClick={() => setOpen(true)}>
      {shown ? <PresenceStatusBadge status={status} presence={presence} /> : <span class="muted">{t.status.set}</span>}
    </EditTrigger>
    {open && <StatusDialog runtime={runtime} opener={trigger.current ?? undefined} onClose={() => setOpen(false)} />}
  </div>
}

export function StatusDialog({ runtime, opener, onClose }: { runtime: Runtime; opener?: HTMLElement; onClose(): void }) {
  const t = useMessages()
  const s = t.status
  const language = useContext(LanguageContext)
  const toast = useContext(ToastContext)
  const [initial] = useState(() => {
    const now = Date.now()
    const status = memberStatus(runtime.getCatalog(), runtime.getSelf().id, now)
    return { status, expiry: statusExpiryChoice(status, now) }
  })
  const [preset, setPreset] = useState<StatusPreset | undefined>(initial.status?.preset)
  const [text, setText] = useState(initial.status?.text ?? '')
  const [expiry, setExpiry] = useState<StatusExpiry>(initial.expiry)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const returnFocus = useRef<HTMLElement>()
  const titleId = useId()
  const presetsId = useId()
  const expiryId = useId()
  const countId = useId()
  const length = statusTextLength(text)
  const tooLong = length > STATUS_TEXT_MAX
  const empty = !preset && !length

  useLayoutEffect(() => {
    const element = dialog.current
    returnFocus.current = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : undefined)
    element?.showModal()
    return () => {
      element?.close()
      if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true })
    }
  }, [opener])

  function close() {
    if (!busy) onClose()
  }
  async function run(write: () => Promise<void>, message: string) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await write()
      toast({ kind: 'status', message })
      onClose()
    } catch (reason) {
      setError(actionError(reason, language))
      setBusy(false)
    }
  }

  return <dialog ref={dialog} class="confirm-dialog status-dialog" aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); close() }}
    onClick={event => {
      // Light dismiss: a click on the backdrop targets the dialog itself, outside its box.
      if (event.target !== event.currentTarget) return
      const box = event.currentTarget.getBoundingClientRect()
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close()
    }}>
    <form class="form-stack" onSubmit={event => {
      event.preventDefault()
      if (empty || tooLong) return
      void run(() => setMyStatus(runtime, { preset, text, expiry }), s.saved)
    }}>
      <div class="status-dialog-heading">
        <h2 id={titleId}>{s.title}</h2>
        <button type="button" class="icon-button" aria-label={s.close} disabled={busy} onClick={close}><Icon name="close" /></button>
      </div>
      <div class="status-presets" role="group" aria-labelledby={presetsId}>
        <span id={presetsId} class="sr-only">{s.presetsLabel}</span>
        {statusPresets.map(value => <button key={value} type="button" class="status-preset" aria-pressed={preset === value}
          disabled={busy} onClick={() => setPreset(preset === value ? undefined : value)}>
          <Icon name={statusIcons[value]} /><span>{s.presets[value]}</span>
        </button>)}
      </div>
      <label class="status-text">
        <span class="sr-only">{s.textLabel}</span>
        <input type="text" value={text} placeholder={s.placeholder} maxLength={STATUS_TEXT_MAX * 4} readOnly={busy}
          enterKeyHint="done" autoComplete="off" aria-invalid={tooLong || undefined} aria-describedby={countId}
          onInput={event => { setText(event.currentTarget.value.replace(/[\r\n]+/g, ' ')); setError('') }} />
        <span id={countId} class="status-count" data-over={tooLong || undefined}
          aria-label={tooLong ? s.tooLong(STATUS_TEXT_MAX) : undefined}>{s.count(length, STATUS_TEXT_MAX)}</span>
      </label>
      <div class="status-expiry">
        <span id={expiryId} class="status-expiry-label">{s.expiry}<InfoHint>{s.expiryHint}</InfoHint></span>
        <div class="language-switcher status-expiry-switcher" role="group" aria-labelledby={expiryId}>
          {statusExpiries.map(value => <button key={value} type="button" aria-pressed={expiry === value} disabled={busy}
            onClick={() => setExpiry(value)}>{s.expiries[value]}</button>)}
        </div>
      </div>
      <ErrorText message={error} />
      <div class="actions">
        <button type="button" disabled={busy || !initial.status}
          onClick={() => { void run(() => clearMyStatus(runtime), s.cleared) }}>{s.clear}</button>
        <button type="submit" class="primary" disabled={busy || empty || tooLong}>{s.save}</button>
      </div>
    </form>
  </dialog>
}

/** The avatar menu row: current status, or a prompt to set one. */
export function StatusMenuButton({ did, runtime, onOpen }: { did: string; runtime: Runtime; onOpen(): void }) {
  const t = useMessages()
  const status = useMemberStatus(did, runtime)
  const label = useStatusLabel()
  return <button type="button" class="header-menu-action header-status" data-empty={!status || undefined}
    aria-label={status ? `${t.status.edit}: ${label(status)}` : t.status.set} onClick={onOpen}>
    <Icon name={status ? statusIcon(status) : 'chat'} /><bdi>{status ? label(status) : t.status.set}</bdi><Icon name="edit" />
  </button>
}

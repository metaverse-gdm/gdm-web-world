import { useContext, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { threadHref } from '../../hooks/useHashRoute'
import { useAction } from '../../hooks/useAction'
import { useMessages } from '../../i18n'
import type { ThreadDraft } from '../../lib/library/local'
import type { Runtime } from '../../lib/runtime'
import { LIMITS, MEMBERS_SCOPE, threadKinds } from '../../lib/wires'
import { reducedMotionQuery } from '../../styles/motion'
import { ErrorText } from '../common'
import { Icon } from '../Icon'
import { ToastContext } from '../Toast'
import { PickMenu } from './PickMenu'
import { useLibrary } from './shared'

const LEAVE_MS = 240
const PUBLIC = 'public'
type Format = 'h' | 'b' | 'list' | 'link' | 'image'

/** Applies Markdown to the selection and says what to select next. */
export function formatText(text: string, start: number, end: number, format: Format): { text: string; start: number; end: number } {
  const chosen = text.slice(start, end)
  const replace = (from: number, to: number, next: string, selectFrom: number, selectTo: number) =>
    ({ text: text.slice(0, from) + next + text.slice(to), start: from + selectFrom, end: from + selectTo })
  if (format === 'b') return replace(start, end, `**${chosen}**`, 2, 2 + chosen.length)
  if (format === 'link' || format === 'image') {
    const lead = format === 'image' ? '![' : '['
    const url = 'https://'
    const at = lead.length + chosen.length + 2
    return replace(start, end, `${lead}${chosen}](${url})`, at, at + url.length)
  }
  const from = text.lastIndexOf('\n', start - 1) + 1
  const lines = text.slice(from, end).split('\n').map(line => `${format === 'h' ? '## ' : '- '}${line}`).join('\n')
  return replace(from, end, lines, lines.length, lines.length)
}

export function ThreadComposer({ runtime, projectId, groupId, onClose }: { runtime: Runtime; projectId?: string; groupId?: string; onClose(): void }) {
  const messages = useMessages()
  const t = messages.library
  const c = t.composer
  const model = useLibrary(runtime)
  const action = useAction()
  const showToast = useContext(ToastContext)
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const pressed = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const [leaving, setLeaving] = useState(false)
  const [draft, setDraft] = useState<ThreadDraft>(() => {
    const saved = runtime.libraryLocal.getDraft()
    // Approved members only, or the group whose shelf is open, unless the writer decides otherwise.
    return { title: '', text: '', kind: 'guide', projectId, ...saved,
      groupId: saved?.groupId !== undefined ? saved.groupId : groupId ?? MEMBERS_SCOPE }
  })
  const game = model.projects.some(entry => entry.projectId === draft.projectId) ? draft.projectId! : ''
  // A draft for a group the writer has left asks again rather than going to more people.
  const scope = draft.groupId === null ? PUBLIC : draft.groupId === MEMBERS_SCOPE || model.groups.some(entry => entry.record.groupId === draft.groupId) ? draft.groupId! : ''
  const ready = !!draft.title.trim() && !!draft.text.trim() && !!scope

  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => { clearTimeout(timer.current); if (element?.open) element.close() }
  }, [])

  const keep = (next: ThreadDraft) => runtime.libraryLocal.saveDraft(next.title.trim() || next.text.trim() ? next : null)
  function change(fields: Partial<ThreadDraft>) {
    const next = { ...draft, ...fields }
    setDraft(next)
    keep(next)
  }
  function close() {
    if (leaving) return
    setLeaving(true)
    timer.current = setTimeout(onClose, window.matchMedia(reducedMotionQuery).matches ? 0 : LEAVE_MS)
  }
  function format(kind: Format) {
    const field = textarea.current
    if (!field) return
    const next = formatText(draft.text, field.selectionStart, field.selectionEnd, kind)
    if (next.text.length > LIMITS.threadText) return
    change({ text: next.text })
    field.value = next.text
    field.focus()
    field.setSelectionRange(next.start, next.end)
  }
  function post() {
    if (!ready || leaving) return
    void action.run(async () => {
      const id = await runtime.library.createThread({ kind: draft.kind, title: draft.title.replace(/\s+/g, ' ').trim(), text: draft.text,
        ...(game && { projectId: game }), ...(scope !== PUBLIC && { groupId: scope }) })
      runtime.libraryLocal.saveDraft(null)
      onClose()
      location.hash = threadHref(id)
    })
  }

  return <dialog ref={dialog} class="library-composer" data-leaving={leaving} aria-labelledby={titleId}
    onPointerDown={event => { pressed.current = event.target === event.currentTarget }}
    onClick={event => {
      if (pressed.current && event.target === event.currentTarget) close()
      pressed.current = false
    }}
    onCancel={event => { if (event.target === event.currentTarget) { event.preventDefault(); close() } }}>
    <form class="library-composer-panel" onSubmit={event => { event.preventDefault(); post() }}>
      <div class="library-composer-head"><h2 id={titleId}>{c.title}</h2>
        <button type="button" class="icon-button" aria-label={c.close} onClick={close}><Icon name="close" /></button></div>
      <div class="library-picks">
        <PickMenu name={c.game} value={game} disabled={action.busy} onChange={value => change({ projectId: value || undefined })}
          options={[{ value: '', label: t.general, mark: <Icon name="book" /> },
            ...model.projects.map(entry => ({ value: entry.projectId, label: model.titleOf(entry.projectId)!, mark: <Icon name="gamepad" /> }))]} />
        <PickMenu name={t.kind} value={draft.kind} disabled={action.busy} onChange={value => change({ kind: threadKinds.find(kind => kind === value)! })}
          options={threadKinds.map(kind => ({ value: kind, label: t.kinds[kind], mark: [...t.kinds[kind]][0], tone: kind }))} />
        <PickMenu name={c.scope} value={scope} disabled={action.busy} onChange={value => change({ groupId: value === PUBLIC ? null : value })}
          options={[{ value: MEMBERS_SCOPE, label: c.members, mark: <Icon name="lock" />, tone: 'group' },
            ...model.groups.map(({ record }) => ({ value: record.groupId, label: t.groupOnly(record.name), mark: <Icon name="lock" />, tone: 'group' })),
            { value: PUBLIC, label: c.everyone, mark: <Icon name="globe" />, tone: 'public' }]} />
      </div>
      <input class="library-composer-title" aria-label={c.heading} placeholder={c.heading} value={draft.title} maxLength={LIMITS.title} autoFocus
        disabled={action.busy} onInput={event => change({ title: event.currentTarget.value })}
        onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }} />
      <div class="library-editor">
        <div role="toolbar" aria-label={c.format}>
          <button type="button" aria-label={c.h} title={c.h} onClick={() => format('h')}>H</button>
          <button type="button" aria-label={c.b} title={c.b} onClick={() => format('b')}>B</button>
          <button type="button" aria-label={c.list} title={c.list} onClick={() => format('list')}><Icon name="list" /></button>
          <button type="button" aria-label={c.link} title={c.link} onClick={() => format('link')}><Icon name="link" /></button>
          <button type="button" aria-label={c.image} title={c.image} onClick={() => format('image')}><Icon name="image" /></button>
        </div>
        <textarea ref={textarea} aria-label={c.body} placeholder={c.bodyHint} value={draft.text} maxLength={LIMITS.threadText}
          disabled={action.busy} onInput={event => change({ text: event.currentTarget.value })} />
      </div>
      <ErrorText message={action.error} />
      <div class="library-composer-actions">
        <button type="button" disabled={action.busy} onClick={() => {
          const saved = keep(draft)
          showToast({ message: saved ? c.draftSaved : c.draftFailed, kind: saved ? 'status' : 'alert' })
          if (saved) close()
        }}>{c.draft}</button>
        <button type="submit" class="primary" disabled={action.busy || !ready}>{c.post}</button>
      </div>
    </form>
  </dialog>
}

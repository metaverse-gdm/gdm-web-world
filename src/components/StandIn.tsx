import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { actionError, LanguageContext, useMessages } from '../i18n'
import { personHref } from '../hooks/useHashRoute'
import { useAdultSettings } from '../hooks/useAdultSettings'
import { listedFor } from '../lib/adultContent'
import { aiConfigured } from '../lib/ai/settings'
import { getDisplayName } from '../lib/identity'
import type { Runtime } from '../lib/runtime'
import { availableStandIn, defaultStandIn, STANDIN_LIMITS } from '../lib/standin/standin'
import { omitDids, standInContext, standInSystemPrompt } from '../lib/standin/context'
import { draftStandInNote, noteWorks } from '../lib/standin/standinNotes'
import type { NoteDraft } from '../lib/standin/standinNotes'
import { StandInBrain } from '../lib/standin/standinBrain'
import { packPrompt, parsePackReply } from '../lib/standin/standinPack'
import { graphemeCount, LIMITS, personId, validStandInFields, validStandInText } from '../lib/wires'
import type { StandInFields, StandInRecord } from '../lib/wires'
import { ErrorText } from './common'
import { Icon } from './Icon'
import { InfoHint } from './InfoHint'
import { ToastContext } from './Toast'

function StandInDialog({ title, children, onClose, busy = false, chat = false, hint }: {
  title: string; children: ComponentChildren; onClose(): void; busy?: boolean; chat?: boolean; hint: string
}) {
  const t = useMessages()
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current
    const opener = document.activeElement
    element?.showModal()
    return () => {
      element?.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])
  // Only the chat closes on a backdrop tap; forms keep unsaved edits. The press must start outside too,
  // so a text selection dragged out of the panel doesn't close it.
  const backdropPressed = useRef(false)
  const outside = (event: MouseEvent) => {
    const rect = event.currentTarget instanceof Element ? event.currentTarget.getBoundingClientRect() : undefined
    return event.target === event.currentTarget && !!rect
      && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)
  }
  return <dialog ref={dialog} class={`confirm-dialog standin-dialog${chat ? ' standin-chat' : ''}`} aria-labelledby={id}
    onPointerDownCapture={event => { backdropPressed.current = chat && outside(event) }}
    onPointerCancel={() => { backdropPressed.current = false }}
    onClick={event => {
      const pressed = backdropPressed.current
      backdropPressed.current = false
      if (pressed && !busy && outside(event)) onClose()
    }}
    onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
    <div class="status-dialog-heading">
      <h2 id={id}>{title} <InfoHint>{hint}</InfoHint></h2>
      <button type="button" class="icon-button" aria-label={t.close} disabled={busy} onClick={onClose}><Icon name="close" /></button>
    </div>
    {children}
  </dialog>
}

export function StandInSettingsButton({ runtime }: { runtime: Runtime }) {
  const t = useMessages()
  const [open, setOpen] = useState(false)
  const did = runtime.getSelf().id
  if (!runtime.getCatalog().roles.get(did)) return null
  const enabled = runtime.getCatalog().standins?.get(did)?.enabled ?? false
  return <div class="standin-settings-entry">
    <button type="button" class="standin-settings-trigger" onClick={() => setOpen(true)}>
      <Icon name="sparkles" />{t.standin.title}<span class="muted">{enabled ? t.standin.on : t.standin.off}</span><Icon name="edit" />
    </button>
    {open && <StandInSettings key={did} runtime={runtime} did={did} onClose={() => setOpen(false)} />}
  </div>
}

export function StandInSettings({ runtime, did, onClose }: { runtime: Runtime; did: string; onClose(): void }) {
  const t = useMessages(), s = t.standin
  const lang = useContext(LanguageContext)
  const toast = useContext(ToastContext)
  const [initial] = useState(() => runtime.getCatalog().standins?.get(did) ?? defaultStandIn())
  const [enabled, setEnabled] = useState(initial.enabled)
  const [persona, setPersona] = useState(initial.persona ?? '')
  const [sources, setSources] = useState(initial.sources)
  const [pack, setPack] = useState(initial.pack ?? [])
  const [tab, setTab] = useState<'settings' | 'pack'>('settings')
  const [busy, setBusy] = useState<'generate' | 'save'>()
  const [error, setError] = useState('')
  const fields: StandInFields = { enabled, sources, ...(persona.trim() && { persona: persona.trim() }),
    ...(pack.length && { pack: pack.map(line => line.trim()) }) }
  const valid = validStandInFields(fields)
  async function generate() {
    if (busy) return
    if (!aiConfigured()) { setError(s.configure); return }
    if (!validStandInFields({ enabled, sources, persona: persona.trim() || undefined })) { setError(s.invalid); return }
    setBusy('generate'); setError('')
    try {
      const { requestChatCompletion } = await import('../lib/ai/llm')
      const lines = parsePackReply(await requestChatCompletion(packPrompt(getDisplayName(did, runtime) ?? t.unnamedPerson, persona.trim(), lang)))
      if (!lines.length) { setError(s.generateFailed); return }
      setPack(lines)
    } catch { setError(s.generateFailed) }
    finally { setBusy(undefined) }
  }
  async function save() {
    if (busy || !valid) return
    setBusy('save'); setError('')
    try {
      if (runtime.getSelf().id !== did) throw new Error(t.denied)
      await runtime.setStandin(fields)
      toast({ kind: 'status', message: s.saved })
      onClose()
    } catch (reason) { setError(actionError(reason, lang)); setBusy(undefined) }
  }
  return <StandInDialog title={s.title} hint={s.hint} busy={!!busy} onClose={onClose}>
    <form class="form-stack" onSubmit={event => { event.preventDefault(); void save() }}>
      <div class="language-switcher standin-tabs" role="group" aria-label={s.title}>
        <button type="button" aria-pressed={tab === 'settings'} onClick={() => setTab('settings')}>{s.settings}</button>
        <button type="button" aria-pressed={tab === 'pack'} onClick={() => setTab('pack')}>{s.pack} ({pack.length})</button>
      </div>
      {tab === 'settings' ? <div class="form-stack">
        <label class="check-row"><input type="checkbox" role="switch" checked={enabled} disabled={!!busy}
          onChange={event => setEnabled(event.currentTarget.checked)} />{s.enabled}</label>
        <label>{s.persona}
          <textarea rows={5} value={persona} placeholder={s.personaHint} maxLength={LIMITS.standinPersona * 4} disabled={!!busy}
            onInput={event => setPersona(event.currentTarget.value)} />
          <span class="status-count" data-over={graphemeCount(persona.trim()) > LIMITS.standinPersona || undefined}>
            {t.status.count(graphemeCount(persona.trim()), LIMITS.standinPersona)}
          </span>
        </label>
        <fieldset class="standin-sources"><legend>{s.sources}</legend>
          {(['works', 'profile'] as const).map(source => <label class="check-row" key={source}>
            <input type="checkbox" checked={sources[source]} disabled={!!busy}
              onChange={event => setSources({ ...sources, [source]: event.currentTarget.checked })} />{s[source]}
          </label>)}
        </fieldset>
      </div> : <div class="form-stack">
        <div class="standin-pack-actions">
          <button type="button" disabled={!!busy} onClick={() => { void generate() }}><Icon name="sparkles" />{busy === 'generate' ? s.generating : s.generate}</button>
          <InfoHint>{s.packHint}</InfoHint>
        </div>
        <div class="standin-lines">
          {pack.map((line, index) => <div class="standin-line" key={index}>
            <label><span class="sr-only">{s.line(index + 1)}</span>
              <textarea rows={2} value={line} disabled={!!busy} maxLength={LIMITS.standinPackLine * 4}
                onInput={event => setPack(pack.map((value, i) => i === index ? event.currentTarget.value.replace(/[\r\n]+/g, ' ') : value))} />
              <span class="status-count" data-over={graphemeCount(line.trim()) > LIMITS.standinPackLine || undefined}>
                {t.status.count(graphemeCount(line.trim()), LIMITS.standinPackLine)}
              </span>
            </label>
            <button type="button" class="icon-button" aria-label={s.remove} disabled={!!busy}
              onClick={() => setPack(pack.filter((_, i) => i !== index))}><Icon name="trash" /></button>
          </div>)}
        </div>
        <button type="button" disabled={!!busy || pack.length >= LIMITS.standinPackLines}
          onClick={() => setPack([...pack, ''])}><Icon name="plus" />{s.add}</button>
      </div>}
      <ErrorText message={error || (!valid ? s.invalid : '')} />
      <div class="actions">
        <button type="button" disabled={!!busy} onClick={onClose}>{t.cancel}</button>
        <button class="primary" type="submit" disabled={!!busy || !valid}><Icon name="save" />{t.status.save}</button>
      </div>
    </form>
  </StandInDialog>
}

export function StandInBadge({ runtime, did, name }: { runtime: Runtime; did: string; name: string }) {
  const [, refresh] = useState(0)
  useEffect(() => runtime.subscribe(() => refresh(n => n + 1)), [runtime])
  const record = availableStandIn(runtime.getCatalog(), did, !!runtime.getPresence(did) || runtime.getSelf().id === did)
  return record ? <AvailableStandIn key={record.signature} runtime={runtime} did={did} name={name} record={record} /> : null
}

function AvailableStandIn({ runtime, did, name, record }: { runtime: Runtime; did: string; name: string; record: StandInRecord }) {
  const s = useMessages().standin
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" class="standin-badge" title={s.talk(name)} aria-label={s.talk(name)} onClick={() => setOpen(true)}>
      <Icon name="sparkles" />{s.badge}
    </button>
    {open && <StandInChat runtime={runtime} did={did} name={name} record={record} onClose={() => setOpen(false)} />}
  </>
}

type Bubble = { text: string; user?: boolean; prepared?: boolean }
export function StandInChat({ runtime, did, name, record, onClose }: {
  runtime: Runtime; did: string; name: string; record: StandInRecord; onClose(): void
}) {
  const t = useMessages(), s = t.standin
  const lang = useContext(LanguageContext)
  const toast = useContext(ToastContext)
  const [brain] = useState(() => new StandInBrain())
  const [bubbles, setBubbles] = useState<Bubble[]>(() => [{ text: s.greeting }])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [exchanged, setExchanged] = useState(false)
  const [draft, setDraft] = useState<NoteDraft>()
  const [noteBusy, setNoteBusy] = useState(false)
  const [noteError, setNoteError] = useState('')
  const [posted, setPosted] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const active = useRef(true)
  useEffect(() => () => { active.current = false }, [])
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight }, [bubbles, busy])
  function stillAvailable() {
    return availableStandIn(runtime.getCatalog(), did, !!runtime.getPresence(did))?.signature === record.signature
  }
  async function send() {
    const heard = input.trim()
    if (!heard || busy || !stillAvailable()) return
    setInput(''); setBusy(true)
    setBubbles(old => [...old, { text: heard, user: true }].slice(-25))
    const system = standInSystemPrompt(standInContext(runtime.getCatalog(), did, record, name), lang)
    const chat = aiConfigured() ? async (messages: Parameters<typeof import('../lib/ai/llm').requestChatCompletion>[0]) => {
      const { requestChatCompletion } = await import('../lib/ai/llm')
      if (!active.current || !stillAvailable()) throw new Error()
      return requestChatCompletion(messages)
    } : undefined
    const reply = await brain.reply(system, heard, record.pack ?? [], s.greeting, chat)
    if (!active.current || !stillAvailable()) return
    if (reply) {
      setBubbles(old => [...old, { text: reply.text, prepared: reply.fallback && !!record.pack?.length }].slice(-25))
      setExchanged(true)
    }
    setBusy(false)
  }
  const approved = !!runtime.getCatalog().roles.get(runtime.getSelf().id)
  const canNote = approved && exchanged && !posted && runtime.canLeaveStandinNote(did)
  const works = record.sources.works ? noteWorks(runtime.getCatalog(), did) : []
  async function openDraft() {
    if (!canNote || noteBusy || busy) return
    setDraft({ text: '' }); setNoteError('')
    if (!aiConfigured()) return
    setNoteBusy(true)
    try {
      const { requestChatCompletion } = await import('../lib/ai/llm')
      if (!active.current || !stillAvailable()) return
      const result = await draftStandInNote(bubbles, works, lang, requestChatCompletion)
      if (active.current) setDraft(result)
    } catch { /* Leave the editable field empty if AI is unavailable. */ }
    finally { if (active.current) setNoteBusy(false) }
  }
  async function postNote() {
    if (!draft || noteBusy || !canNote || !validStandInText(draft.text.trim(), LIMITS.standinNote)) return
    setNoteBusy(true); setNoteError('')
    try {
      await runtime.leaveStandinNote(did, draft.text.trim(), draft.projectId)
      if (active.current) { setPosted(true); setDraft(undefined) }
      toast({ kind: 'status', message: s.notePosted })
    } catch (reason) { if (active.current) setNoteError(actionError(reason, lang)) }
    finally { if (active.current) setNoteBusy(false) }
  }
  return <StandInDialog title={draft ? s.noteFor(name) : `${name} · ${s.replyLabel}`} hint={draft ? s.noteHint : s.chatHint}
    onClose={onClose} chat={!draft} busy={noteBusy}>
    {draft ? <form class="form-stack standin-note-form" onSubmit={event => { event.preventDefault(); void postNote() }}>
      <label>{s.noteText}
        <textarea rows={4} value={draft.text} placeholder={noteBusy ? s.noteDrafting : undefined} maxLength={LIMITS.standinNote * 4}
          disabled={noteBusy} onInput={event => setDraft({ ...draft, text: event.currentTarget.value.replace(/[\r\n]+/g, ' ') })} />
        <span class="status-count" data-over={graphemeCount(draft.text.trim()) > LIMITS.standinNote || undefined}>
          {t.status.count(graphemeCount(draft.text.trim()), LIMITS.standinNote)}
        </span>
      </label>
      {works.length > 0 && <label>{s.noteWork}
        <select value={draft.projectId ?? ''} disabled={noteBusy}
          onChange={event => setDraft({ ...draft, projectId: event.currentTarget.value || undefined })}>
          <option value="">{s.noteNoWork}</option>
          {works.map(work => <option key={work.id} value={work.id}>{work.title}</option>)}
        </select>
      </label>}
      <ErrorText message={noteError} />
      <div class="actions">
        <button type="button" disabled={noteBusy} onClick={() => setDraft(undefined)}>{t.cancel}</button>
        <button type="submit" class="primary" disabled={noteBusy || !canNote || !validStandInText(draft.text.trim(), LIMITS.standinNote)}>
          <Icon name="mail" />{s.leaveNote}
        </button>
      </div>
    </form> : <>
    <div class="standin-bubbles" ref={list} role="log" aria-live="polite">
      {bubbles.map((bubble, index) => <div key={index} class="standin-bubble" data-user={!!bubble.user}>
        <span>{bubble.user ? s.you : s.replyLabel}{bubble.prepared ? ` · ${s.prepared}` : ''}</span>
        <p>{bubble.text}</p>
      </div>)}
      {busy && <div class="muted" role="status">{s.thinking}</div>}
    </div>
    <form class="standin-compose" onSubmit={event => { event.preventDefault(); void send() }}>
      <input aria-label={s.message} placeholder={s.message} value={input} maxLength={STANDIN_LIMITS.heardChars}
        onInput={event => setInput(event.currentTarget.value)} autoComplete="off" enterKeyHint="send" />
      <button type="submit" class="primary icon-button" aria-label={s.send} disabled={busy || !input.trim()}><Icon name="send" /></button>
    </form>
    {exchanged && <div class="standin-note-actions">
      {posted ? <span class="muted" role="status"><Icon name="check" />{s.notePosted}</span>
        : <button type="button" class="standin-leave-note" aria-label={s.noteFor(name)} disabled={busy || !canNote}
          onClick={() => { void openDraft() }}><Icon name="mail" />{s.leaveNote}</button>}
      <InfoHint>{!approved ? s.noteApproval : !canNote && !posted ? s.noteCooldown : s.noteHint}</InfoHint>
    </div>}
    </>}
  </StandInDialog>
}

/** The owner sees all received notes. Other approved members can see and retract their own. */
export function StandInNotes({ runtime, did }: { runtime: Runtime; did: string }) {
  const t = useMessages(), s = t.standin
  const lang = useContext(LanguageContext)
  const toast = useContext(ToastContext)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const adult = useAdultSettings()
  const catalog = runtime.getCatalog(), self = runtime.getSelf().id
  if (!catalog.roles.get(self)) return null
  const notes = (catalog.standinNotes.get(did) ?? []).filter(note => self === did || personId(note) === self)
  if (!notes.length) return null
  async function retract(signature: string) {
    if (busy) return
    setBusy(signature); setError('')
    try {
      await runtime.deleteStandinNote(did, signature)
      toast({ kind: 'status', message: s.noteDeleted })
    } catch (reason) { setError(actionError(reason, lang)) }
    finally { setBusy('') }
  }
  return <section class="standin-notes">
    <h2 class="profile-subheading"><Icon name="mail" />{s.notes} <InfoHint>{s.noteHint}</InfoHint></h2>
    <ul>{notes.map(note => {
      const linked = note.projectId ? catalog.projects.get(note.projectId) : undefined
      const author = personId(note), work = linked && listedFor(linked, adult) ? linked : undefined
      return <li key={note.signature}>
        <div class="standin-note-meta">
          <a href={personHref(author)}>{omitDids(getDisplayName(author, runtime) ?? t.unnamedPerson)}</a>
          <time dateTime={new Date(note.createdAt).toISOString()}>{new Date(note.createdAt).toLocaleDateString(lang)}</time>
          {author === self && <button class="icon-button" type="button" aria-label={s.noteDelete} title={s.noteDelete}
            disabled={!!busy} onClick={() => { void retract(note.signature) }}><Icon name="trash" /></button>}
        </div>
        {work && <a href={`#/p/${work.projectId}`}>{omitDids(work.title)}</a>}
        <p>{omitDids(note.text)}</p>
      </li>
    })}</ul>
    <ErrorText message={error} />
  </section>
}

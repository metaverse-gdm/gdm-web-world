import { useState } from 'preact/hooks'
import { useAction } from '../../hooks/useAction'
import { threadHref } from '../../hooks/useHashRoute'
import { useMessages } from '../../i18n'
import { agentPermissions } from '../../lib/library/agent'
import type { AgentPermission, AgentRequest } from '../../lib/library/agent'
import type { Runtime } from '../../lib/runtime'
import { LIMITS } from '../../lib/wires'
import { ErrorText } from '../common'
import { Icon } from '../Icon'
import { InfoHint } from '../InfoHint'
import { PostingApprovalNotice } from '../PostingApprovalNotice'
import { LockChip, shortDid, shortTime, useLibrary } from './shared'
import type { LibraryModel } from './shared'

const icons = { read: 'book', skill: 'wrench', group: 'lock', comment: 'chat', draft: 'edit', post: 'arrowUp' } as const satisfies Record<AgentPermission, string>
/** Longer than the three lines a card shows. */
const PREVIEW = 120

function Connection({ runtime }: { runtime: Runtime }) {
  const messages = useMessages()
  const t = messages.libraryMake
  const m = messages.mcp
  const [code, setCode] = useState('')
  const enabled = runtime.preferences.get().mcpEnabled?.value ?? false
  const status = runtime.mcp.get()
  const connected = enabled && status.state === 'connected'
  const canPair = enabled && status.ready && !status.fingerprint && (status.state === 'unpaired' || status.state === 'error')
  return <section class="library-node" aria-label={t.node}>
    <div class="library-node-head"><span class="library-node-icon" aria-hidden="true"><Icon name="node" /></span>
      <div><h2>mistl</h2><code>{shortDid(runtime.getSelf().id)}</code></div>
      <span class="library-node-state" role="status" data-connected={connected}>{connected ? t.connected : m.states[enabled ? status.state : 'disabled']}</span></div>
    <label class="library-permission"><span>{m.enable}</span>
      <input type="checkbox" role="switch" checked={enabled} onChange={event => { setCode(''); runtime.preferences.setMcpEnabled(event.currentTarget.checked) }} /></label>
    {canPair && <form onSubmit={event => { event.preventDefault(); void runtime.mcp.pair(code); setCode('') }}>
      <input aria-label={m.code} placeholder={m.code} value={code} required maxLength={128} autoComplete="off" spellcheck={false} disabled={status.busy}
        onInput={event => setCode(event.currentTarget.value)} />
      <button type="submit" class="library-blue" disabled={status.busy || !code.trim()}>{m.pair}</button><InfoHint>{m.pairHint}</InfoHint></form>}
    {status.stalled && <p class="library-none" role="status">{m.stalled}</p>}
    {enabled && status.ready && status.state !== 'unpaired' && <button type="button" class="library-unpair" disabled={status.busy} onClick={() => void runtime.mcp.unpair()}>{m.unpair}</button>}
    <ErrorText message={!enabled ? '' : status.operationError ? m.operationError : !status.ready && status.state === 'error' ? m.startError : ''} />
  </section>
}

function Request({ request, runtime, model }: { request: AgentRequest; runtime: Runtime; model: LibraryModel }) {
  const messages = useMessages()
  const t = messages.libraryMake
  const action = useAction()
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<{ title: string; text: string }>()
  // Read past the display filters: a request must never look different from what it will publish.
  const thread = request.type === 'reply' ? runtime.library.view().threads.find(entry => entry.id === request.threadId) : undefined
  const missing = request.type === 'reply' && !thread
  const groupId = request.type === 'thread' ? request.groupId : thread?.groupId
  const game = model.titleOf(request.type === 'thread' ? request.projectId : thread?.projectId)
  const title = request.type === 'thread' ? request.title : thread ? t.replyTo(thread.title) : t.missingThread
  const minutes = Math.max(0, Math.floor((Date.now() - request.at) / 60_000))
  const age = minutes < 1 ? t.now : minutes < 60 ? t.minutes(minutes) : minutes < 1440 ? t.hours(Math.floor(minutes / 60)) : t.days(Math.floor(minutes / 1440))
  const long = request.text.length > PREVIEW || request.text.split('\n').length > 3
  return <li class="library-request-card" aria-label={title}>
    <p class="library-meta"><span class="library-agent-badge">{request.type === 'thread' ? t.post : t.comment}</span>
      {request.type === 'thread' && <span class="library-kind" data-kind={request.kind}>{messages.library.kinds[request.kind]}</span>}
      <span class="library-game">{game ?? messages.library.general}</span>
      {!missing && (groupId === undefined ? <span class="library-public"><Icon name="globe" />{t.open}</span> : <LockChip>{model.groupName(groupId) ?? groupId}</LockChip>)}
      <time dateTime={new Date(request.at).toISOString()}>{age}</time></p>
    {editing ? <form onSubmit={event => {
      event.preventDefault()
      runtime.libraryAgent.edit(request.id, { ...(request.type === 'thread' && { title: editing.title.trim() }), text: editing.text })
      setEditing(undefined)
    }}>
      {request.type === 'thread' && <input aria-label={t.heading} value={editing.title} required maxLength={LIMITS.title} onInput={event => setEditing({ ...editing, title: event.currentTarget.value })} />}
      <textarea aria-label={t.body} rows={8} value={editing.text} required maxLength={request.type === 'thread' ? LIMITS.threadText : LIMITS.replyText}
        onInput={event => setEditing({ ...editing, text: event.currentTarget.value })} />
      <div class="library-request-actions"><button type="button" onClick={() => setEditing(undefined)}>{t.cancel}</button>
        <button type="submit" class="library-blue" disabled={!editing.text.trim() || request.type === 'thread' && !editing.title.trim()}>{t.save}</button></div>
    </form> : <>
      <h3>{thread ? <a href={threadHref(thread.id)}>{title}</a> : title}</h3>
      <p class="library-request-text" data-open={open}>{request.text}</p>
      {long && <button type="button" class="library-quiet-text" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t.showLess : t.showAll}</button>}
      <div class="library-request-actions">
        <button type="button" class="icon-button" aria-label={t.reject} title={t.reject} disabled={action.busy} onClick={() => runtime.libraryAgent.reject(request.id)}><Icon name="close" /></button>
        {!missing && <><button type="button" class="icon-button" aria-label={t.edit} title={t.edit} disabled={action.busy}
          onClick={() => setEditing({ title: request.type === 'thread' ? request.title : '', text: request.text })}><Icon name="edit" /></button>
          <button type="button" class="library-blue" disabled={action.busy || !model.member} onClick={() => void action.run(() => runtime.libraryAgent.approve(request.id))}>{t.approve}</button></>}
      </div></>}
    <ErrorText message={action.error} />
  </li>
}

export function AgentPage({ runtime }: { runtime: Runtime }) {
  const messages = useMessages()
  const t = messages.libraryMake
  const model = useLibrary(runtime)
  const permissions = runtime.libraryAgent.permissions()
  const queue = runtime.libraryAgent.queue()
  const log = runtime.libraryAgent.log()
  const self = runtime.getSelf()
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime()
  const when = (at: number) => at >= today ? shortTime(at).slice(6) : at >= yesterday ? t.yesterday : shortTime(at).slice(0, 5)
  return <div class="library-agent">
    <div class="library-agent-side">
      <Connection runtime={runtime} />
      <section class="library-permissions" aria-label={t.permissions}>
        {agentPermissions.map(name => <div key={name} class="library-permission-row">
          <label class="library-permission"><span class="library-permission-icon" aria-hidden="true"><Icon name={icons[name]} /></span><span>{t.permission[name]}</span>
            <input type="checkbox" role="switch" checked={permissions[name]} onChange={event => runtime.libraryAgent.setPermission(name, event.currentTarget.checked)} /></label>
          {name === 'post' && <span class="library-permission-hint" data-shown={permissions.post && permissions.group}><InfoHint>{t.stillAsks}</InfoHint></span>}
        </div>)}
      </section>
    </div>
    <div class="library-agent-main">
      <section aria-labelledby="library-queue"><h2 id="library-queue">{t.queue}<span class="library-count">{queue.length}</span></h2>
        {!model.member && <div class="library-box"><PostingApprovalNotice linked={!!self.delegation} pending={runtime.hasPendingApprovalRequest()} linkToForm /></div>}
        {queue.length ? <ul class="library-requests">{queue.map(request => <Request key={request.id} request={request} runtime={runtime} model={model} />)}</ul>
          : <p class="library-box library-none">{t.queueEmpty}</p>}</section>
      <section class="library-box library-log" aria-labelledby="library-log"><h2 id="library-log">{t.log}</h2>
        {log.length ? <ol>{log.map((entry, index) => <li key={`${entry.at} ${index}`}><time dateTime={new Date(entry.at).toISOString()}>{when(entry.at)}</time>
          <span class="library-agent-badge">{t.logKinds[entry.kind]}</span><span>{entry.text}</span></li>)}</ol> : <p class="library-none">{t.logEmpty}</p>}</section>
    </div>
  </div>
}

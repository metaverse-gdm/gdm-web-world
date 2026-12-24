import { useState } from 'preact/hooks'
import { useMessages } from '../i18n'
import type { Runtime } from '../lib/runtime'
import { ErrorText } from './common'
import { Icon } from './Icon'
import { PostingApprovalNotice } from './PostingApprovalNotice'
import { InfoHint } from './InfoHint'

export function McpSettings({ runtime }: { runtime: Runtime }) {
  const t = useMessages().mcp
  const enabled = runtime.preferences.get().mcpEnabled?.value ?? false
  const status = runtime.mcp.get()
  const self = runtime.getSelf()
  const writeEnabled = runtime.preferences.get().mcpWriteEnabled?.value ?? false
  const [code, setCode] = useState('')
  const canPair = status.ready && !status.fingerprint && (status.state === 'unpaired' || status.state === 'error')

  return <section class="panel mcp-settings" aria-labelledby="mcp-settings-title">
    <h2 id="mcp-settings-title"><Icon name="link" />{t.title}<InfoHint>{t.hint}</InfoHint></h2>
    <label class="check-row">
      <input type="checkbox" role="switch" checked={enabled} onChange={event => {
        setCode('')
        runtime.preferences.setMcpEnabled(event.currentTarget.checked)
      }} />{t.enable}
    </label>
    {enabled && <div class="mcp-actions">
      <label class="check-row">
        <input type="checkbox" role="switch" checked={writeEnabled}
          onChange={event => runtime.preferences.setMcpWriteEnabled(event.currentTarget.checked)} />
        <Icon name="edit" />{t.enableWrite}
      </label>
      <InfoHint>{t.writeHint}</InfoHint>
    </div>}
    {enabled && writeEnabled && !runtime.getCatalog().roles.get(self.id) &&
      <PostingApprovalNotice linked={!!self.delegation} pending={runtime.hasPendingApprovalRequest()} linkToForm />}
    <p class="muted" role="status">{t.status}: {t.states[status.state]}</p>
    {enabled && status.stalled && <p class="muted" role="status">{t.stalled}</p>}
    {enabled && status.fingerprint && <div class="settings-identity mcp-fingerprint">
      <span>{t.fingerprint}</span><code>{status.fingerprint}</code>
    </div>}
    {enabled && canPair && <form class="form-stack" onSubmit={event => {
      event.preventDefault()
      void runtime.mcp.pair(code)
      setCode('')
    }}>
      <label>{t.code}<input value={code} required maxLength={128} autoComplete="off" spellcheck={false}
        disabled={status.busy} onInput={event => setCode(event.currentTarget.value)} /></label>
      <div><button type="submit" class="primary" disabled={status.busy || !code.trim()}>{t.pair}</button> <InfoHint>{t.pairHint}</InfoHint></div>
    </form>}
    {enabled && status.ready && status.state !== 'unpaired' && <div class="mcp-actions">
      <button type="button" class="danger" disabled={status.busy} onClick={() => { void runtime.mcp.unpair() }}>{t.unpair}</button>
      <InfoHint>{t.unpairHint}</InfoHint>
    </div>}
    {enabled && status.busy && <p class="muted" role="status">{t.busy}</p>}
    <ErrorText message={enabled && status.operationError ? t.operationError : ''} />
    <ErrorText message={enabled && !status.ready && status.state === 'error' ? t.startError : ''} />
  </section>
}

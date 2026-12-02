import { useRef, useState } from 'preact/hooks'
import { useMessages } from '../i18n'
import { blockedVrm } from '../lib/identity/sharedAvatars'
import { confirmed, prepareVrmFile } from '../lib/identity/vrmSettings'
import type { PreparedVrm } from '../lib/identity/vrmSettings'
import type { Runtime } from '../lib/runtime'
import { FilePicker } from './FilePicker'
import { Icon } from './Icon'
import { InfoHint } from './InfoHint'
import { VrmLicenseSummary } from './VrmLicenseSummary'

const unchecked = { rights: false, attested: false, standin: false }
export function VrmSettings({ runtime }: { runtime: Runtime }) {
  const messages = useMessages(), t = messages.vrm
  const [draft, setDraft] = useState<PreparedVrm>()
  const [consent, setConsent] = useState(unchecked)
  const [busy, setBusy] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [error, setError] = useState('')
  const picking = useRef(0)
  const own = runtime.vrm.own()
  const blocked = own && blockedVrm(runtime.getCatalog().avatarBlocks, own.vrmRef, own.sha256)
  function reset() { picking.current++; setDraft(undefined); setConsent(unchecked); setError('') }
  async function pick(file: File) {
    reset()
    const selection = picking.current
    try {
      const prepared = await prepareVrmFile(file)
      if (selection === picking.current) setDraft(prepared)
    } catch { if (selection === picking.current) setError(t.invalid) }
  }
  async function save(action: () => void | Promise<void>) {
    if (busy) return
    setBusy(true)
    try { await action(); reset() } catch { setError(t.failed) } finally { setBusy(false) }
  }
  function checkbox(key: keyof typeof consent, label: string) {
    return <label class="vrm-check"><input type="checkbox" checked={consent[key]} disabled={busy}
      onChange={event => {
        const checked = event.currentTarget.checked
        setConsent(previous => ({ ...previous, [key]: checked }))
      }} />{label}</label>
  }
  return <details class="vrm-settings" open={blocked || undefined} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary><Icon name="user" />{t.settings}{own && <small>{blocked ? t.blocked : t.active}</small>}</summary>
    {(expanded || blocked) && <div class="vrm-form">
      <div class="vrm-picker"><FilePicker accept=".vrm" choose={own ? t.replace : t.choose} hint={t.fileHint}
        disabled={busy} fileName={draft?.name} onPick={file => void pick(file)} /><InfoHint>{t.hint}</InfoHint></div>
      {draft ? <>
        <strong>{t.preview}</strong><VrmLicenseSummary license={draft.license} />
        {draft.license.verdict !== 'redistributable' && <><p class="vrm-warning" role="status">{t.warning}</p>{checkbox('attested', t.attest)}</>}
        {checkbox('rights', t.rights)}{checkbox('standin', t.standin)}
        <div class="vrm-actions"><button type="button" class="primary" disabled={busy || !confirmed(draft.license.verdict, consent)}
          onClick={() => void save(() => runtime.vrm.save(draft, consent))}><Icon name="upload" />{t.share}</button>
          <button type="button" disabled={busy} onClick={reset}>{messages.cancel}</button></div>
      </> : own && <>
        <label class="vrm-check"><input type="checkbox" checked={own.standin} disabled={busy} onChange={event => {
          const allowed = event.currentTarget.checked
          void save(() => runtime.vrm.standin(allowed))
        }} />{t.standin}</label>
        <button type="button" disabled={busy} onClick={() => void save(runtime.vrm.remove)}><Icon name="close" />{t.remove}</button>
      </>}
      {error && <p class="error" role="alert">{error}</p>}
    </div>}
  </details>
}

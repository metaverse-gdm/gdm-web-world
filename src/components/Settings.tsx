import { useContext, useEffect, useRef, useState } from 'preact/hooks'
import { ScopeVaultPanel, VaultPanel } from '@tik-choco/mistvault/preact'
import type { VaultLocale } from '@tik-choco/mistvault'
import type { Runtime } from '../lib/runtime'
import { getDisplayName, getProfile, saveDisplayNamePreference } from '../lib/identity'
import { CATALOG_SCOPE_ID } from '../config'
import { LanguageContext, useMessages } from '../i18n'
import type { Language } from '../i18n'
import { LIMITS } from '../lib/wires'
import { clearVaultLink, pendingVaultCode } from '../lib/vault/vaultLink'
import { AdultSettingsPanel } from './AdultGate'
import { BackLink, CopyDid, ErrorText } from './common'
import { Icon } from './Icon'
import { MistlPairing } from './MistlPairing'
import { InlineTextEdit } from './InlineProfileEdit'
import { InfoHint } from './InfoHint'
import { McpSettings } from './McpSettings'
import { Select } from './Select'
import { StandInSettingsButton } from './StandIn'
import { DEFAULT_AMBIENT_SIZE } from '../lib/localPreferences'
import type { AmbientSize } from '../lib/localPreferences'

let revealAdvanced = false
/** Opens the advanced section on the next settings visit (e.g. from the approval prompt). */
export const showAdvancedSettings = () => { revealAdvanced = true }
let revealAi = false
export const showAiSettings = () => { revealAi = true }

function LazyAiSettings() {
  const t = useMessages()
  const [Panel, setPanel] = useState<typeof import('./AiSettings').AiSettings>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    void import('./AiSettings').then(module => {
      if (active) setPanel(() => module.AiSettings)
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [])
  return Panel ? <Panel /> : failed ? <ErrorText message={t.aiRequestFailed} /> : <p role="status" class="muted">{t.loading}</p>
}

const vaultLocales: Record<Language, VaultLocale> = { ja: 'ja', en: 'en', zh: 'zh-CN' }

export function SettingsPage({ runtime }: { runtime: Runtime }) {
  const t = useMessages()
  const lang = useContext(LanguageContext)
  const preferences = runtime.preferences.get()
  const { id: self, delegation, expiresSoon } = runtime.getSelf()
  const role = runtime.getCatalog().roles.get(self)
  const preference = preferences.displayName?.value
  // A signed profile, including changes from another same-origin app, is the
  // member's canonical name. Keep the explicitly blank local preference.
  const displayName = preference === '' ? '' : (role ? getProfile(self, runtime)?.displayName : undefined)
    ?? preference ?? getDisplayName(self, runtime) ?? ''
  const admin = role === 'admin'
  const [vaultCode, setVaultCode] = useState(pendingVaultCode)
  useEffect(() => {
    const update = () => setVaultCode(pendingVaultCode())
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  const advanced = useRef<HTMLDetailsElement>(null)
  const pairingHeading = useRef<HTMLHeadingElement>(null)
  const [advancedOpen] = useState(() => {
    const open = revealAdvanced || !!expiresSoon
    revealAdvanced = false
    return open
  })
  const [aiOpen, setAiOpen] = useState(() => {
    const open = revealAi
    revealAi = false
    return open
  })
  function goToPairing() {
    const details = advanced.current
    const heading = pairingHeading.current
    if (!details || !heading) return
    // Reveal the entire form before moving focus and scrolling into it.
    details.dataset.pairingJump = ''
    details.open = true
    heading.focus({ preventScroll: true })
    heading.scrollIntoView({ block: 'start' })
    delete details.dataset.pairingJump
  }
  return <section class="screen-stack content-width" aria-label={t.settings}>
    <BackLink />
    {!delegation && <div>
      <button type="button" class="primary" aria-controls="mistl-pairing" onClick={goToPairing}>{t.pairing.title}</button>
    </div>}
    <section class="panel preferences">
      <div class="profile-subheading">{t.displayName}<InfoHint>{t.displayNameHint}</InfoHint></div>
      <InlineTextEdit key={self} label={t.displayName} maxLength={LIMITS.displayName}
        value={displayName}
        onSave={name => saveDisplayNamePreference(name, runtime)}>
        {displayName || t.unnamedPerson}
      </InlineTextEdit>
    </section>
    <AdultSettingsPanel />
    {role && <section class="panel"><StandInSettingsButton runtime={runtime} /></section>}
    <details class="advanced-settings" open={aiOpen} onToggle={event => setAiOpen(event.currentTarget.open)}>
      <summary>{t.aiSettings}<Icon name="chevron" /></summary>
      <div class="advanced-body">{aiOpen && <LazyAiSettings />}</div>
    </details>
    <details class="advanced-settings personal-vault" open={vaultCode !== undefined}>
      <summary>{t.personalVault.title}<Icon name="chevron" /></summary>
      <div class="advanced-body"><div class="panel">
        <p>{t.personalVault.saved}</p>
        <p class="muted">{t.personalVault.separate}</p>
        <VaultPanel controller={runtime.personalVault} locale={vaultLocales[lang]} appName="GDM World" pendingCode={vaultCode}
          onPendingHandled={() => { clearVaultLink(); setVaultCode(undefined) }} />
      </div></div>
    </details>
    <McpSettings runtime={runtime} />
    <details ref={advanced} class="advanced-settings" open={advancedOpen}>
      <summary>{t.advancedSettings}<Icon name="chevron" /></summary>
      <div class="advanced-body"><div class="screen-stack">
        <section class="panel">
          <div class="settings-identity"><span class="field-label">{t.browserDid}<InfoHint label={t.didHelp}>{t.didHint}</InfoHint></span><CopyDid did={runtime.identity.did} /></div>
        </section>
        <MistlPairing runtime={runtime} headingRef={pairingHeading} />
        <div class="panel vault-section" data-configurable={admin}>
          <ScopeVaultPanel vault={runtime.scopeVault} locale={vaultLocales[lang]} />
          <p class="scope-label">{t.scopeId} <code>{CATALOG_SCOPE_ID}</code></p>
        </div>
      </div></div>
    </details>
    <details class="advanced-settings developer-settings">
      <summary>{t.developerOptions}<Icon name="chevron" /></summary>
      <div class="advanced-body"><div class="panel developer-options">
        <div class="developer-option">
          <label class="check-row">
            <input type="checkbox" role="switch" checked={preferences.showConnectionStatus?.value ?? false}
              onChange={event => runtime.preferences.setShowConnectionStatus(event.currentTarget.checked)} />{t.showConnectionStatus}
          </label>
          <InfoHint>{t.showConnectionStatusHint}</InfoHint>
        </div>
        <div class="developer-option">
          <Select<AmbientSize> label={t.ambientSize} value={preferences.ambientSize?.value ?? DEFAULT_AMBIENT_SIZE}
            options={[{ value: 'compact', label: t.ambientCompact }, { value: 'wide', label: t.ambientWide }, { value: 'extra-wide', label: t.ambientExtraWide }]}
            onChange={value => runtime.preferences.setAmbientSize(value)} />
          <InfoHint>{t.ambientSizeHint}</InfoHint>
        </div>
      </div></div>
    </details>
  </section>
}

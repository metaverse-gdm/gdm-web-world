import { useState } from 'preact/hooks'
import { useMessages } from '../i18n'
import { useAdultSettings } from '../hooks/useAdultSettings'
import { confirmAdultAge, effectiveAdultMode, revokeAdultAge, setAdultMode } from '../lib/adultContent'
import type { AdultMode } from '../lib/adultContent'
import { ConfirmDialog } from './common'
import { InfoHint } from './InfoHint'
import { Select } from './Select'

/** Self-declared age check. It is not a legal age verification, and the answer never leaves this device. */
export function AgeConfirmDialog({ mode, opener, onClose }: {
  mode: Exclude<AdultMode, 'hide'>; opener?: HTMLElement; onClose(confirmed: boolean): void
}) {
  const t = useMessages()
  return <ConfirmDialog message={t.adult.dialogMessage} confirm={t.adult.confirm} cancelLabel={t.adult.cancel}
    confirmClass="primary" opener={opener} onClose={accepted => {
      if (accepted) confirmAdultAge(mode)
      onClose(accepted)
    }}>
    <p class="muted">{t.adult.dialogNote}</p>
  </ConfirmDialog>
}

export function AdultBadge() {
  const t = useMessages()
  return <span class="adult-badge">{t.adult.label}</span>
}

/** Stands in for a work's images and videos. Nothing is requested for it, and no media element is rendered. */
export function AdultCover({ decorative = false }: { decorative?: boolean }) {
  const t = useMessages()
  const [asking, setAsking] = useState<HTMLElement>()
  return <div class="thumbnail adult-cover" aria-hidden={decorative || undefined}>
    <span class="adult-cover-label">{t.adult.label}</span>
    {!decorative && <>
      <strong>{t.adult.coverTitle}</strong>
      <span>{t.adult.coverBody}</span>
      <button type="button" onClick={event => setAsking(event.currentTarget)}>{t.adult.reveal}</button>
    </>}
    {asking && <AgeConfirmDialog mode="show" opener={asking} onClose={() => setAsking(undefined)} />}
  </div>
}

/** The viewer's choice for adult works, with a way to withdraw the self-declaration. */
export function AdultSettingsPanel() {
  const t = useMessages()
  const settings = useAdultSettings()
  const [asking, setAsking] = useState<Exclude<AdultMode, 'hide'>>()
  const mode = effectiveAdultMode(settings)
  return <section class="panel preferences adult-settings" aria-labelledby="adult-settings-title">
    <div class="profile-subheading"><span id="adult-settings-title">{t.adult.settingsTitle}</span><InfoHint>{t.adult.settingsHint}</InfoHint></div>
    <Select<AdultMode> label={t.adult.mode} value={mode} options={[
      { value: 'hide', label: t.adult.modeHide }, { value: 'blur', label: t.adult.modeBlur }, { value: 'show', label: t.adult.modeShow },
    ]} onChange={value => {
      if (value === 'hide' || settings.confirmed) setAdultMode(value)
      else setAsking(value)
    }} />
    <p class="muted" role="status">{settings.confirmed ? t.adult.confirmed : t.adult.unconfirmed}</p>
    {settings.confirmed && <div><button type="button" onClick={revokeAdultAge}>{t.adult.revoke}</button></div>}
    {asking && <AgeConfirmDialog mode={asking} onClose={() => setAsking(undefined)} />}
  </section>
}

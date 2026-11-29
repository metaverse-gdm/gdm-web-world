import { useContext, useId } from 'preact/hooks'
import { useMessages } from '../i18n'
import type { RecruitmentDraft } from '../lib/localPreferences'
import { isHttpUrl, LIMITS } from '../lib/wires'
import { mergeRecruitmentRoles, recruitmentPresets, recruitmentRoleLabel } from '../lib/recruitmentRoles'
import type { ProjectRecruitment } from '../lib/wires'
import { ExternalLink } from './common'
import { InfoHint } from './InfoHint'
import { Icon } from './Icon'
import { MarkdownView } from './MarkdownView'
import { TagInput } from './TagInput'
import { ToastContext } from './Toast'

export function RecruitmentEditor({ recruitment, onChange, pendingRole, onPendingRoleChange }: {
  recruitment?: RecruitmentDraft; onChange(value: RecruitmentDraft): void
  pendingRole: string; onPendingRoleChange(text: string): void
}) {
  const messages = useMessages()
  const t = messages.recruitment
  const labels = messages.projectForm
  const titleId = useId()
  const value: RecruitmentDraft = recruitment ?? { enabled: false, roles: [], description: '' }
  const update = (fields: Partial<RecruitmentDraft>) => onChange({ ...value, ...fields })
  return <section class="section-divider form-stack recruitment-editor" aria-labelledby={titleId}>
    <div class="recruitment-heading"><h2 id={titleId} class="field-label"><Icon name="users" />{t.title}</h2><InfoHint>{t.help}</InfoHint></div>
    <label class="check-row recruitment-toggle">
      <input type="checkbox" role="switch" checked={value.enabled} name="recruitment-enabled"
        onChange={event => update({ enabled: event.currentTarget.checked })} />{labels.recruit}
    </label>
    {value.enabled && <>
      <TagInput tags={value.roles} pending={pendingRole} onChange={roles => update({ roles })}
        onPendingChange={onPendingRoleChange} label={t.rolesLabel} placeholder={t.rolePlaceholder} labelIcon="tag" hint={labels.tagHint}
        maxLength={LIMITS.recruitmentRole} maxCount={LIMITS.recruitmentRoles} merge={mergeRecruitmentRoles}
        display={role => recruitmentRoleLabel(role, t.roleNames)} removeLabel={t.removeRole} suggestions={recruitmentPresets} />
      <div class="project-description-field">
        <div class="row-between"><div class="field-label"><label for={`${titleId}-description`}><span class="field-label"><Icon name="alignLeft" />{labels.recruitmentDescription}</span></label><InfoHint>{labels.markdown}</InfoHint></div>
          <span class="muted text-count" id={`${titleId}-count`}>{value.description.length}/{LIMITS.recruitmentDescription}</span></div>
        <textarea id={`${titleId}-description`} name="recruitment-description" rows={4} maxLength={LIMITS.recruitmentDescription}
          aria-describedby={`${titleId}-count`} value={value.description} onInput={event => update({ description: event.currentTarget.value })} />
      </div>
      <div class="project-description-field">
        <label for={`${titleId}-contact-input`}><span class="field-label"><Icon name="mail" />{t.contactOptional}</span></label>
        <input id={`${titleId}-contact-input`} name="recruitment-contact" maxLength={LIMITS.recruitmentContact}
          aria-describedby={`${titleId}-contact`} value={value.contact ?? ''} onInput={event => update({ contact: event.currentTarget.value })} />
        <small class="muted" id={`${titleId}-contact`}>{labels.contactPublic}</small>
      </div>
    </>}
  </section>
}

export function RecruitmentDetails({ recruitment }: { recruitment: ProjectRecruitment }) {
  const t = useMessages()
  const titleId = useId()
  const showToast = useContext(ToastContext)
  const { roles, description, contact } = recruitment
  async function copyContact(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      showToast({ message: t.copied, kind: 'status' })
    } catch {
      showToast({ message: t.copyFailed, kind: 'alert' })
    }
  }
  return <section class="recruitment-details" aria-labelledby={titleId}>
    <h2 id={titleId}>{t.recruitment.title} <span class="recruitment-badge">{t.recruitment.active}</span></h2>
    {roles.length > 0 && <ul class="work-tags" aria-label={t.recruitment.rolesLabel}>
      {roles.map(role => <li key={role}><span>{recruitmentRoleLabel(role, t.recruitment.roleNames)}</span></li>)}
    </ul>}
    {description.trim() && <div class="recruitment-description"><MarkdownView text={description} /></div>}
    {contact && (isHttpUrl(contact) ? <div class="actions"><ExternalLink href={contact} primary>{t.recruitment.apply}</ExternalLink></div>
      : <div class="recruitment-contact">
        <p><strong>{t.recruitment.contact}:</strong> <bdi>{contact}</bdi></p>
        <div class="actions"><button type="button" onClick={() => { void copyContact(contact) }}>{t.recruitment.copyContact}</button></div>
      </div>)}
  </section>
}

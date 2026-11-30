import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useMessages } from '../i18n'
import { profileLinkService } from '../lib/profileLinks'
import { isHttpUrl } from '../lib/wires'
import { profileLimits, validateProfileLinks } from '../lib/identity'
import type { ProfileLink } from '../lib/identity'
import { Icon } from './Icon'
import { InfoHint } from './InfoHint'
import { useInlineSave } from './InlineProfileEdit'

function LinkChip({ link, compact = false }: { link: ProfileLink; compact?: boolean }) {
  const service = profileLinkService(link.url)
  const label = link.label ?? service.label
  return <a class="profile-link-chip" href={link.url} target="_blank" rel="noopener noreferrer me"
    aria-label={label} title={`${label} — ${link.url}`}>
    <Icon name={service.icon} />{!compact && <bdi>{label}</bdi>}
  </a>
}

export function ProfileLinks({ links, compact = false }: { links?: readonly ProfileLink[]; compact?: boolean }) {
  const t = useMessages()
  const safeLinks = links?.filter(link => isHttpUrl(link.url))
  return !!safeLinks?.length && <span class="profile-links" data-compact={compact} role="group" aria-label={t.profileLinks.title}>
    {safeLinks.map((link, index) => <LinkChip key={`${index}:${link.url}`} link={link} compact={compact} />)}
  </span>
}

type Draft = { index?: number; url: string; label: string }

export function ProfileLinksEditor({ links = [], editable, onSave }: {
  links?: ProfileLink[]; editable: boolean; onSave(links: ProfileLink[]): Promise<void>
}) {
  const t = useMessages()
  const labels = t.profileLinks
  const action = useInlineSave()
  const [managing, setManaging] = useState(false)
  const [draft, setDraft] = useState<Draft>()
  const urlInput = useRef<HTMLInputElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const atLimit = links.length >= profileLimits.links
  const service = draft && isHttpUrl(draft.url.trim()) ? profileLinkService(draft.url.trim()) : undefined
  const draftOpen = draft !== undefined
  const draftIndex = draft?.index
  useLayoutEffect(() => {
    if (draftOpen) urlInput.current?.focus()
    else if (restoreFocus.current && !action.busy) {
      restoreFocus.current = false
      addButton.current?.focus({ preventScroll: true })
    }
  }, [draftOpen, draftIndex, action.busy])

  function closeDraft() {
    restoreFocus.current = true
    setDraft(undefined)
    action.setError('')
  }
  function save(next: ProfileLink[], done = () => {}) {
    if (!validateProfileLinks(next)) { action.setError(t.invalidUrl); return }
    void action.save(() => onSave(next), done)
  }
  function move(index: number, direction: number) {
    const next = [...links]
    const target = index + direction
    if (target < 0 || target >= next.length) return
    ;[next[index], next[target]] = [next[target], next[index]]
    save(next)
  }
  if (!editable) return <ProfileLinks links={links} />
  return <section class="profile-links-section" aria-label={labels.title}>
    <div class="profile-link-header">
      <h2 class="profile-subheading">{labels.title}</h2>
      <InfoHint>{labels.hint}</InfoHint>
    </div>
    {!managing && <ProfileLinks links={links} />}
    {managing && !!links.length && <ul class="profile-link-list">
      {links.map((link, index) => <li key={`${index}:${link.url}`}>
        <LinkChip link={link} />
        <div class="profile-link-controls">
          <button type="button" class="icon-button" title={labels.edit} aria-label={`${labels.edit}: ${link.label ?? profileLinkService(link.url).label}`}
            disabled={action.busy || !!draft} onClick={() => setDraft({ index, url: link.url, label: link.label ?? '' })}><Icon name="edit" /></button>
          <button type="button" class="icon-button" title={labels.up} aria-label={labels.up} disabled={action.busy || !!draft || index === 0} onClick={() => move(index, -1)}><Icon name="arrowUp" /></button>
          <button type="button" class="icon-button" title={labels.down} aria-label={labels.down} disabled={action.busy || !!draft || index === links.length - 1} onClick={() => move(index, 1)}><Icon name="arrowDown" /></button>
          <button type="button" class="icon-button" title={t.remove} aria-label={`${t.remove}: ${link.label ?? profileLinkService(link.url).label}`}
            disabled={action.busy || !!draft} onClick={() => save(links.filter((_, i) => i !== index))}><Icon name="trash" /></button>
        </div>
      </li>)}
    </ul>}
    <div class="profile-link-controls">
      <button ref={addButton} type="button" disabled={atLimit || action.busy || !!draft} onClick={() => setDraft({ url: '', label: '' })}>
        <Icon name="plus" />{labels.add}
      </button>
      {!!links.length && <button type="button" disabled={action.busy || !!draft} onClick={() => setManaging(!managing)}>
        <Icon name={managing ? 'check' : 'edit'} />{managing ? labels.done : labels.edit}
      </button>}
    </div>
    {draft && <form class="profile-link-form" noValidate onSubmit={event => {
      event.preventDefault()
      const url = draft.url.trim(), label = draft.label.trim()
      if (!isHttpUrl(url)) { action.setError(t.invalidUrl); return }
      if (label.length > profileLimits.linkLabel) { action.setError(t.profileTooLong(profileLimits.linkLabel)); return }
      const link = { url, ...(label ? { label } : {}) }
      const next = draft.index === undefined ? [...links, link] : links.map((old, index) => index === draft.index ? link : old)
      save(next, closeDraft)
    }} onKeyDown={event => {
      if (event.key === 'Escape' && !action.pending.current) { event.preventDefault(); event.stopPropagation(); closeDraft() }
    }}>
      <label>URL<input ref={urlInput} type="url" inputMode="url" placeholder="https://" maxLength={profileLimits.linkUrl} value={draft.url} disabled={action.busy}
        onInput={event => { setDraft({ ...draft, url: event.currentTarget.value }); action.setError('') }} /></label>
      {service && <label>{labels.label}<span class="profile-link-label-input"><Icon name={service.icon} />
        <input placeholder={service.label} maxLength={profileLimits.linkLabel} value={draft.label} disabled={action.busy}
          onInput={event => { setDraft({ ...draft, label: event.currentTarget.value }); action.setError('') }} />
      </span></label>}
      <div class="actions">
        <button type="button" disabled={action.busy} onClick={closeDraft}>{t.cancel}</button>
        <button type="submit" class="primary" disabled={action.busy}>{t.saveProfile}</button>
      </div>
    </form>}
    {action.error && <p class="inline-edit-error" role="alert">{action.error}</p>}
  </section>
}

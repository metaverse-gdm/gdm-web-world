import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useMessages } from '../i18n'
import { LIMITS } from '../lib/wires'
import type { ProfileLink } from '../lib/wires'
import { Avatar } from './Avatar'
import { AvatarEditor } from './AvatarEditor'
import { EditTrigger, InlineTextEdit, useInlineSave } from './InlineProfileEdit'
import { MarkdownView } from './MarkdownView'
import { ProfileLinksEditor } from './ProfileLinks'

type ProfilePatch = { name?: string; bio?: string; avatarCid?: string | null; links?: ProfileLink[] }

export function ProfileFields({ headingId, name, bio, avatarCid, links, editable, group = false, onSave, actions, children }: {
  headingId: string; name?: string; bio?: string; avatarCid?: string; links?: ProfileLink[]; editable: boolean; group?: boolean
  onSave(patch: ProfilePatch): Promise<void>; actions?: ComponentChildren; children?: ComponentChildren
}) {
  const t = useMessages()
  const [avatarOpen, setAvatarOpen] = useState(false)
  const [draft, setDraft] = useState(avatarCid)
  const [uploading, setUploading] = useState(false)
  const avatarAction = useInlineSave()
  const trigger = useRef<HTMLButtonElement>(null)
  const editor = useRef<HTMLFormElement>(null)
  const restoreFocus = useRef(false)
  const nameLabel = group ? t.groups.name : t.displayName
  const bioLabel = group ? t.groups.bio : t.bio
  const avatar = <Avatar cid={avatarCid} group={group} large />
  const nameContent = <bdi>{name ?? t.unnamedPerson}</bdi>
  useLayoutEffect(() => {
    if (avatarOpen) editor.current?.querySelector<HTMLElement>('input[type="file"]')?.focus()
    else if (restoreFocus.current) {
      restoreFocus.current = false
      trigger.current?.focus({ preventScroll: true })
    }
  }, [avatarOpen])
  function close() {
    restoreFocus.current = true
    setAvatarOpen(false)
    avatarAction.setError('')
  }
  return <>
    <div class="row-between detail-heading profile-heading">
      <h1 id={headingId} data-unnamed={!name || undefined}>
        {editable ? <EditTrigger label={t.editField(t.avatar)} buttonRef={trigger} onClick={() => {
          if (avatarOpen) return
          setDraft(avatarCid)
          setAvatarOpen(true)
        }}>{avatar}</EditTrigger> : avatar}
        {editable ? <InlineTextEdit value={name ?? ''} label={nameLabel}
          maxLength={group ? LIMITS.groupName : LIMITS.displayName} required
          onSave={next => onSave({ name: next })}>{nameContent}</InlineTextEdit> : nameContent}
      </h1>
      {actions}
    </div>
    {editable && avatarOpen && <form class="form-stack profile-avatar-edit" ref={editor} onSubmit={event => {
      event.preventDefault()
      if (uploading || avatarAction.pending.current) return
      if (draft === avatarCid) { close(); return }
      void avatarAction.save(() => onSave({ avatarCid: draft ?? null }), close)
    }} onKeyDown={event => {
      if (event.key === 'Escape' && !avatarAction.pending.current && !uploading) {
        event.preventDefault()
        event.stopPropagation()
        close()
      }
    }}>
      <AvatarEditor cid={draft} group={group} disabled={avatarAction.busy} onChange={setDraft} onBusyChange={setUploading} />
      {avatarAction.error && <p class="inline-edit-error" role="alert">{avatarAction.error}</p>}
      <div class="actions">
        <button type="button" disabled={avatarAction.busy || uploading} onClick={close}>{t.cancel}</button>
        <button type="submit" class="primary" disabled={avatarAction.busy || uploading}>{t.saveProfile}</button>
      </div>
    </form>}
    {children}
    {!group && (editable || bio) && <h2 class="profile-subheading">{bioLabel}</h2>}
    {editable ? <div class={`description profile-bio${group ? '' : ' profile-bio--person'}`}>
      <InlineTextEdit value={bio ?? ''} label={bioLabel} multiline maxLength={LIMITS.bio}
        hint={group ? t.groups.bioHint : t.bioHint}
        onSave={next => onSave({ bio: next })}>
        {bio ? <MarkdownView text={bio} /> : <span class="muted">{group ? t.bioEmpty : t.bioPrompt}</span>}
      </InlineTextEdit>
    </div> : bio && <div class="description profile-bio"><MarkdownView text={bio} /></div>}
    {!group && <ProfileLinksEditor links={links} editable={editable} onSave={links => onSave({ links })} />}
  </>
}

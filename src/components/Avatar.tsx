import { useState } from 'preact/hooks'
import { useImageUrl } from '../hooks/useImageUrl'
import { useProfileImageUrl } from '../lib/identity'
import { useMessages } from '../i18n'
import type { PresenceActivity } from '../lib/wires'
import { loadMediaImage } from '../lib/thumbnails'
import { Icon } from './Icon'

/** Decorative beside a person's or group's visible name. */
export function Avatar({ cid, group = false, large = false, presence, legacyImage }: { cid?: string; group?: boolean; large?: boolean; presence?: PresenceActivity; legacyImage?: boolean }) {
  const avatar = <span class={`avatar${large ? ' avatar--large' : ''}`} aria-hidden="true">
    {group ? <GroupAvatarContent key={cid} cid={cid} /> : <PersonAvatarContent key={cid} cid={cid} legacyImage={legacyImage} />}
  </span>
  return presence && !group ? <span class="presence-avatar">{avatar}<PresenceDot activity={presence} /></span> : avatar
}

export function PresenceDot({ activity }: { activity: PresenceActivity }) {
  const t = useMessages()
  return <span class="presence-dot" role="img" aria-label={t.presence[activity]} title={t.presence[activity]} />
}

function PersonAvatarContent({ cid, legacyImage }: { cid?: string; legacyImage?: boolean }) {
  return <AvatarContent src={useProfileImageUrl(cid, legacyImage)} />
}

function GroupAvatarContent({ cid }: { cid?: string }) {
  return <AvatarContent src={useImageUrl(cid, loadMediaImage)} group />
}

function AvatarContent({ src, group = false }: { src?: string; group?: boolean }) {
  const [failed, setFailed] = useState(false)
  return src && !failed ? <img src={src} alt="" decoding="async" onError={() => setFailed(true)} />
    : <Icon name={group ? 'users' : 'user'} />
}

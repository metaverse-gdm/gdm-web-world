import { useState } from 'preact/hooks'
import { useImageUrl } from '../hooks/useImageUrl'
import { useProfileImageUrl } from '../lib/identity'
import { useMessages } from '../i18n'
import type { PresenceActivity } from '../lib/wires'
import { loadMediaImage } from '../lib/thumbnails'
import { Icon } from './Icon'

/** Pass the display name when the avatar identifies someone on its own. */
export function Avatar({ cid, group = false, large = false, presence, legacyImage, name }: { cid?: string; group?: boolean; large?: boolean; presence?: PresenceActivity; legacyImage?: boolean; name?: string }) {
  const alt = name?.trim() ?? ''
  const avatar = <span class={`avatar${large ? ' avatar--large' : ''}`} aria-hidden={alt ? undefined : true}>
    {group ? <GroupAvatarContent key={cid} cid={cid} alt={alt} /> : <PersonAvatarContent key={cid} cid={cid} legacyImage={legacyImage} alt={alt} />}
  </span>
  return presence && !group ? <span class="presence-avatar">{avatar}<PresenceDot activity={presence} /></span> : avatar
}

export function PresenceDot({ activity }: { activity: PresenceActivity }) {
  const t = useMessages()
  return <span class="presence-dot" role="img" aria-label={t.presence[activity]} title={t.presence[activity]} />
}

function PersonAvatarContent({ cid, legacyImage, alt }: { cid?: string; legacyImage?: boolean; alt: string }) {
  return <AvatarContent src={useProfileImageUrl(cid, legacyImage)} alt={alt} />
}

function GroupAvatarContent({ cid, alt }: { cid?: string; alt: string }) {
  return <AvatarContent src={useImageUrl(cid, loadMediaImage)} alt={alt} group />
}

function AvatarContent({ src, alt, group = false }: { src?: string; alt: string; group?: boolean }) {
  const [failed, setFailed] = useState(false)
  return src && !failed ? <img src={src} alt={alt} decoding="async" onError={() => setFailed(true)} />
    : <Icon name={group ? 'users' : 'user'} />
}

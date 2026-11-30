import { useState } from 'preact/hooks'
import { useImageUrl } from '../hooks/useImageUrl'
import { useProfileImageUrl } from '../lib/identity'
import { loadMediaImage } from '../lib/thumbnails'
import { Icon } from './Icon'

/** Decorative beside a person's or group's visible name. */
export function Avatar({ cid, group = false, large = false }: { cid?: string; group?: boolean; large?: boolean }) {
  return <span class={`avatar${large ? ' avatar--large' : ''}`} aria-hidden="true">
    {group ? <GroupAvatarContent key={cid} cid={cid} /> : <PersonAvatarContent key={cid} cid={cid} />}
  </span>
}

function PersonAvatarContent({ cid }: { cid?: string }) {
  return <AvatarContent src={useProfileImageUrl(cid)} />
}

function GroupAvatarContent({ cid }: { cid?: string }) {
  return <AvatarContent src={useImageUrl(cid, loadMediaImage)} group />
}

function AvatarContent({ src, group = false }: { src?: string; group?: boolean }) {
  const [failed, setFailed] = useState(false)
  return src && !failed ? <img src={src} alt="" decoding="async" onError={() => setFailed(true)} />
    : <Icon name={group ? 'users' : 'user'} />
}

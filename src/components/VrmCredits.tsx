import { useEffect, useState } from 'preact/hooks'
import { useMessages } from '../i18n'
import type { createVrmSource } from '../lib/identity/vrmSource'
import type { VrmLicense } from '../lib/identity/vrmLicense'
import { avatarRefCid } from '@tik-choco/mistseed/avatar/core'
import type { BillboardMember } from '../lib/plaza/members'
import type { Runtime } from '../lib/runtime'
import { Icon } from './Icon'
import { VrmLicenseSummary } from './VrmLicenseSummary'

export function VrmCredits({ member, runtime, source }: { member: BillboardMember; runtime: Runtime; source: ReturnType<typeof createVrmSource> }) {
  const t = useMessages().vrm
  const [result, setResult] = useState<{ license: VrmLicense; sha256: string }>()
  const [failed, setFailed] = useState(false)
  const { vrmRef, sha256, attested } = member
  useEffect(() => {
    let active = true
    if (vrmRef) void source.get(vrmRef, { sha256, attested }).then(({ license, sha256 }) => {
      if (active) setResult({ license, sha256 })
    }).catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [vrmRef, sha256, attested, source])
  if (!vrmRef) return null
  return <div class="vrm-card-credit">
    <strong>{t.credits}</strong>
    {result && <VrmLicenseSummary license={result.license} />}
    {failed && <p role="status">{t.unavailable}</p>}
    {runtime.getCatalog().roles.get(runtime.getSelf().id) === 'admin' && <button type="button" onClick={() => {
      if (window.confirm(t.confirmHide)) void runtime.blockAvatar(result ? { sha256: result.sha256 } : { cid: avatarRefCid(vrmRef) })
        .catch(() => setFailed(true))
    }}><Icon name="shield" />{t.hide}</button>}
  </div>
}

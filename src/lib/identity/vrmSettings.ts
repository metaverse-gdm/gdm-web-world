import { formatAvatarRef, parseAvatarRef, sealAvatar, SEALED_AVATAR_NAME } from '@tik-choco/mistseed/avatar/core'
import { addBlob } from '../mistClient'
import { validSha256 } from '../wires'
import { parseVrmLicense, VRM_MAX_BYTES } from './vrmLicense'
import type { VrmVerdict } from './vrmLicense'

const termsVersion = 1
export type LocalVrm = {
  vrmRef: string; sha256: string; verdict: VrmVerdict; attestedAt: number; termsVersion: number; standin: boolean
}
export type VrmConsent = { rights: boolean; attested: boolean; standin: boolean }
export function confirmed(verdict: VrmVerdict, consent: VrmConsent) {
  return consent.rights === true && (verdict === 'redistributable' || consent.attested === true)
}
export async function modelDigest(bytes: Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
}
export async function prepareVrmFile(file: File) {
  if (!/\.vrm$/i.test(file.name) || !file.size || file.size > VRM_MAX_BYTES) throw new Error('Invalid VRM file')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const license = parseVrmLicense(bytes)
  if (!license.version || bytes.length !== file.size) throw new Error('Invalid VRM container')
  const verdict = license.verdict
  return {
    license, name: file.name,
    async confirm(consent: VrmConsent, check: (sha256: string) => void, store = addBlob): Promise<LocalVrm> {
      if (!confirmed(verdict, consent)) throw new Error('Missing VRM consent')
      const sha256 = await modelDigest(bytes)
      check(sha256)
      const sealed = await sealAvatar(bytes)
      check(sha256)
      const cid = await store(SEALED_AVATAR_NAME, sealed.bytes)
      const vrmRef = formatAvatarRef(cid, sealed.key)
      if (!parseAvatarRef(vrmRef)?.key) throw new Error('Invalid sealed reference')
      check(sha256)
      return { vrmRef, sha256, verdict, attestedAt: Date.now(), termsVersion, standin: consent.standin === true }
    },
  }
}
export type PreparedVrm = Awaited<ReturnType<typeof prepareVrmFile>>
export const settingKey = (did: string) => 'gdm-world:vrm:1:' + did

/** null records an explicit removal so reconnecting viewers also receive the clear. */
export function readLocalVrm(did: string): LocalVrm | null | undefined {
  try {
    const raw = localStorage.getItem(settingKey(did))
    if (!raw) return
    const value = JSON.parse(raw)
    if (value === null) return null
    if (parseAvatarRef(value.vrmRef)?.key && validSha256(value.sha256)
      && ['redistributable', 'attestation-required', 'invalid'].includes(value.verdict)
      && Number.isSafeInteger(value.attestedAt) && value.attestedAt > 0 && value.termsVersion === termsVersion
      && typeof value.standin === 'boolean') return value as LocalVrm
  } catch { /* Ignore unreadable or obsolete settings. */ }
}

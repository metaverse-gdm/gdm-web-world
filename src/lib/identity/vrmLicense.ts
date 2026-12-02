export type VrmVerdict = 'redistributable' | 'attestation-required' | 'invalid'
export const VRM_MAX_BYTES = 30 * 1024 * 1024
const cc = ['CC0', 'CC_BY', 'CC_BY_SA', 'CC_BY_NC', 'CC_BY_NC_SA', 'CC_BY_ND', 'CC_BY_NC_ND']
const publicLicense = 'https://vrm.dev/licenses/1.0/'

export type VrmLicense = {
  version: '1.0' | '0.x' | undefined
  title: string
  authors: string[]
  credit: string
  conditions: {
    avatarPermission?: string; allowRedistribution?: boolean; commercialUsage?: string
    modification?: string; creditNotation?: string; licenseName?: string
    allowedUserName?: string; violentUssageName?: string; sexualUssageName?: string; commercialUssageName?: string
    allowExcessivelyViolentUsage?: boolean; allowExcessivelySexualUsage?: boolean
    allowPoliticalOrReligiousUsage?: boolean; allowAntisocialOrHateUsage?: boolean
  }
  urls: { licenseUrl?: string; otherLicenseUrl?: string; otherPermissionUrl?: string }
  modelVersion?: string
  copyrightInformation?: string
  contactInformation?: string
  references?: string[]
  thirdPartyLicenses?: string
  thumbnailImage?: number
  verdict: VrmVerdict
}

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
function extensions(bytes: Uint8Array) {
  if (bytes.length < 20 || bytes.length > VRM_MAX_BYTES) return
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u32 = (at: number) => view.getUint32(at, true)
  if (u32(0) !== 0x46546c67 || u32(4) !== 2 || u32(8) !== bytes.length || u32(16) !== 0x4e4f534a) return
  let chunks = 0
  for (let at = 12; at < bytes.length;) {
    if (at + 8 > bytes.length) return
    const size = u32(at)
    const type = u32(at + 4)
    if (size % 4 || at + 8 + size > bytes.length || chunks > 0 && type === 0x4e4f534a || chunks !== 1 && type === 0x004e4942) return
    at += 8 + size
    chunks++
  }
  try {
    const json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, 20 + u32(12))))
    if (json?.asset?.version === '2.0' && object(json.extensions)) return json.extensions as Record<string, unknown>
  } catch { /* Malformed container. */ }
}

export function parseVrmLicense(bytes: Uint8Array): VrmLicense {
  const result: VrmLicense = { version: undefined, title: '', authors: [], credit: '', conditions: {}, urls: {}, verdict: 'invalid' }
  const ext = extensions(bytes)
  if (!ext || ('VRMC_vrm' in ext) === ('VRM' in ext)) return result
  const modern = 'VRMC_vrm' in ext
  const vrm = modern ? ext.VRMC_vrm : ext.VRM
  if (!object(vrm)) return result
  result.version = modern ? '1.0' : '0.x'
  if (!object(vrm.meta)) return result
  const meta = vrm.meta
  let valid = modern ? vrm.specVersion === '1.0'
    : vrm.specVersion === undefined || typeof vrm.specVersion === 'string' && /^0\.\d+$/.test(vrm.specVersion)
  function string(key: string, required = false): string | undefined {
    const v = meta[key]
    if (v === undefined && !required) return
    if (typeof v === 'string' && (!required || v.trim())) return v
    valid = false
  }
  function strings(key: string, required = false): string[] | undefined {
    const v = meta[key]
    if (v === undefined && !required) return
    if (Array.isArray(v) && v.length && v.every(s => typeof s === 'string' && (!required || s.trim()))) return v
    valid = false
  }
  function token(key: string, allowed: string[], fallback?: string) {
    const value = string(key) ?? fallback
    if (value !== undefined && !allowed.includes(value)) valid = false
    return value
  }
  function flag(key: string) {
    const value = meta[key]
    if (value !== undefined && typeof value !== 'boolean') valid = false
    return value === true
  }
  function link(key: keyof VrmLicense['urls']) {
    const value = string(key)
    if (!value) return
    try {
      const url = new URL(value)
      if (/^https?:$/.test(url.protocol) && !url.username && !url.password) { result.urls[key] = value; return }
    } catch { /* Keep unsafe links out of the UI. */ }
    valid = false
  }
  result.title = string(modern ? 'name' : 'title', modern) ?? ''
  result.modelVersion = string('version')
  result.contactInformation = string('contactInformation')
  const thumbnail = meta[modern ? 'thumbnailImage' : 'texture']
  if (typeof thumbnail === 'number' && Number.isSafeInteger(thumbnail) && thumbnail >= (modern ? 0 : -1)) result.thumbnailImage = thumbnail
  else if (thumbnail !== undefined) valid = false
  link('otherLicenseUrl')
  const c = result.conditions
  if (modern) {
    result.authors = strings('authors', true) ?? []
    result.references = strings('references')
    result.copyrightInformation = string('copyrightInformation')
    result.thirdPartyLicenses = string('thirdPartyLicenses')
    link('licenseUrl')
    if (result.urls.licenseUrl !== publicLicense) valid = false
    c.avatarPermission = token('avatarPermission', ['onlyAuthor', 'onlySeparatelyLicensedPerson', 'everyone'], 'onlyAuthor')
    c.commercialUsage = token('commercialUsage', ['personalNonProfit', 'personalProfit', 'corporation'], 'personalNonProfit')
    c.modification = token('modification', ['prohibited', 'allowModification', 'allowModificationRedistribution'], 'prohibited')
    c.creditNotation = token('creditNotation', ['required', 'unnecessary'], 'required')
    c.allowRedistribution = flag('allowRedistribution')
    for (const key of ['allowExcessivelyViolentUsage', 'allowExcessivelySexualUsage', 'allowPoliticalOrReligiousUsage', 'allowAntisocialOrHateUsage'] as const) c[key] = flag(key)
  } else {
    const author = string('author'), reference = string('reference')
    result.authors = author ? [author] : []
    result.references = reference ? [reference] : []
    link('otherPermissionUrl')
    c.avatarPermission = c.allowedUserName = token('allowedUserName', ['OnlyAuthor', 'ExplicitlyLicensedPerson', 'Everyone'])
    c.licenseName = token('licenseName', [...cc, 'Redistribution_Prohibited', 'Other'])
    if (!c.licenseName || !c.avatarPermission) valid = false
    c.commercialUsage = c.commercialUssageName = token('commercialUssageName', ['Allow', 'Disallow'])
    for (const [key, field] of [['violentUssageName', 'allowExcessivelyViolentUsage'], ['sexualUssageName', 'allowExcessivelySexualUsage']] as const) {
      const value = c[key] = token(key, ['Allow', 'Disallow'])
      if (value) c[field] = value === 'Allow'
    }
    if (c.licenseName && cc.includes(c.licenseName)) {
      c.allowRedistribution = true
      c.creditNotation = c.licenseName === 'CC0' ? 'unnecessary' : 'required'
      c.modification = c.licenseName.endsWith('_ND') ? 'noDerivatives' : c.licenseName.endsWith('_SA') ? 'shareAlike' : 'allowModificationRedistribution'
      if (c.licenseName.includes('_NC')) c.commercialUsage = 'Disallow'
      result.urls.licenseUrl = c.licenseName === 'CC0' ? 'https://creativecommons.org/publicdomain/zero/1.0/'
        : 'https://creativecommons.org/licenses/' + c.licenseName.slice(3).toLowerCase().replaceAll('_', '-') + '/4.0/'
    } else if (c.licenseName === 'Redistribution_Prohibited') c.allowRedistribution = false
  }
  result.credit = [result.copyrightInformation ?? result.authors.join(', '), result.thirdPartyLicenses, ...(result.references ?? [])].filter(Boolean).join('\n')
  if (valid) result.verdict = c.allowRedistribution && c.avatarPermission === (modern ? 'everyone' : 'Everyone')
    ? 'redistributable' : 'attestation-required'
  return result
}

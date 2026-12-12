import { normalizeGdmWorldProfile, validateProfileBody } from '@tik-choco/mistseed/profile'
import type { ProfileBody, ProfileContent } from '@tik-choco/mistseed/profile'
import { checkProfileImage, createProfileImageSource, makeProfileImage, sniffImage } from '@tik-choco/mistseed/profile/image'
import { AVATAR_FETCH_TIMEOUT_MS, withTimeout } from '@tik-choco/mistseed/avatar/core'
import type { DidIdentity } from '../../crypto/didIdentity'
import type { Catalog } from '../catalogStore'
import type { Runtime } from '../runtime'
import { getImageBlob } from '../imageBlobs'
import { addBlob, getBlob, pinBlob } from '../mistClient'
import { LIMITS, makeWire, personId, validCid, validProfileLinks } from '../wires'
import type { ProfileRecord } from '../wires'
import { stableStringify } from '../wireSign'
import type { MemberView, ProfileLink, ProfilePatch, ProfileView } from './types'

// Accept a catalog snapshot for pure projections (e.g. MCP and activity).
type ProfileCatalog = Pick<Catalog, 'profiles' | 'roles' | 'sharedProfiles'>
export type ProfileSource = { getCatalog(): ProfileCatalog } | ProfileCatalog
const catalogOf = (source: ProfileSource) => 'getCatalog' in source ? source.getCatalog() : source

export function getProfile(did: string, source: ProfileSource): ProfileView | undefined {
  const catalog = catalogOf(source)
  const record = catalog.profiles.get(did)
  const shared = catalog.sharedProfiles?.get(did)
  if (shared && catalog.roles.get(did)) return { did, ...shared,
    ...(shared.imageCid && record?.avatarCid === shared.imageCid && { legacyImage: true }) }
  if (!record) return
  const { displayName, bio, avatarCid, links, updatedAt } = record
  const normalized = normalizeGdmWorldProfile(record).body
  // The old wire permitted some text/URL values outside the v2 contract.
  // Preserve them for legacy display instead of dropping saved data.
  return { did, displayName, bio, imageCid: normalized?.imageCid ?? avatarCid, links, updatedAt,
    ...(avatarCid && { legacyImage: true }) }
}

/** Only normalized, owner-verified legacy content is eligible for a v2 migration. */
export function legacyProfileBody(record: ProfileRecord): ProfileBody | undefined {
  const checked = validateProfileBody(normalizeGdmWorldProfile(record).body)
  if (!checked.ok) return
  // The normalizer intentionally omits invalid fields. Do not silently clear
  // an older valid GDM record just because it cannot be represented in v2.
  if (stableStringify(checked.body) !== stableStringify({ displayName: record.displayName, updatedAt: record.updatedAt,
    ...(record.bio !== undefined && { bio: record.bio }), ...(record.links !== undefined && { links: record.links }),
    ...(record.avatarCid !== undefined && { imageCid: record.avatarCid }) })) return
  return checked.body
}

/** The v1 signed copy has narrower limits. Never change its existing schema. */
export function legacyProfileFields(body: ProfileContent) {
  const trimLimit = (text: string, limit: number) => {
    let result = ''
    for (const character of text) {
      if (result.length + character.length > limit) break
      result += character
    }
    return result.trim()
  }
  const displayName = trimLimit(body.displayName, LIMITS.displayName)
  const bio = trimLimit(body.bio ?? '', LIMITS.bio)
  const links = body.links?.map(({ url, label }) => {
    const trimmed = label && trimLimit(label, LIMITS.profileLinkLabel)
    return { url, ...(trimmed && { label: trimmed }) }
  }).filter(link => validProfileLinks([link]))
  return { displayName, ...(bio && { bio }), ...(validCid(body.imageCid) && { avatarCid: body.imageCid }),
    ...(links?.length && { links }) }
}

/** Publish the unchanged v1 schema, signed independently from the v2 record. */
export async function publishLegacyProfile(identity: DidIdentity, did: string, body: ProfileContent, {
  current, eligible, publish,
}: {
  current(): ProfileRecord | undefined; eligible(): boolean; publish(wire: ProfileRecord): void
}) {
  const fields = legacyProfileFields(body)
  while (eligible()) {
    const previous = current()
    if (previous && stableStringify(fields) === stableStringify({ displayName: previous.displayName,
      ...(previous.bio !== undefined && { bio: previous.bio }), ...(previous.avatarCid !== undefined && { avatarCid: previous.avatarCid }),
      ...(previous.links !== undefined && { links: previous.links }) })) return
    const wire = await makeWire(identity, { type: 'gdmw:profile', ...fields,
      updatedAt: Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1) })
    if (!eligible() || personId(wire) !== did) return
    if (current()?.signature !== previous?.signature) continue
    publish(wire)
    return
  }
}

export function listMembers(source: ProfileSource): MemberView[] {
  const catalog = catalogOf(source)
  return [...catalog.roles].flatMap(([did, role]) => role ? [{ did, role, profile: getProfile(did, catalog) }] : [])
}

/** Approval-request names are a GDM fallback, not signed profiles. */
export function getDisplayName(did: string, runtime: Runtime): string | undefined {
  return getProfile(did, runtime)?.displayName ?? runtime.displayNameFor(did)
}

export function subscribe(listener: () => void, runtime: Runtime): () => void {
  return runtime.subscribe(listener)
}

// Settings also permits unapproved people and blank local names. Preserve
// that path rather than treating it as an ordinary signed-profile patch.
export const saveDisplayNamePreference = (name: string, runtime: Runtime) => runtime.saveDisplayName(name)

export async function updateMyProfile(patch: ProfilePatch, runtime: Runtime): Promise<void> {
  const did = runtime.getSelf().id
  const profile = getProfile(did, runtime)
  const displayName = patch.displayName ?? getDisplayName(did, runtime)
  if (!displayName) throw new Error('Profile name is required')
  // Runtime rebases this patch on the latest verified winner, which may have
  // changed through another app since the editor was opened.
  await runtime.saveProfile({ ...patch, ...(!profile && { displayName }) })
}

const images = createProfileImageSource({ fetch: cid => getImageBlob(cid),
  store: (name, bytes, pin) => pin ? pinBlob(name, bytes) : addBlob(name, bytes) })
export async function uploadProfileImage(file: File) {
  if (!file.size || file.size > 12 * 1024 * 1024 || !sniffImage(new Uint8Array(await file.slice(0, 12).arrayBuffer()))) {
    throw new Error('JPEG・PNG・WebP の画像を 12 MB 以下で選んでください。')
  }
  const { bytes } = await makeProfileImage(file)
  return images.publish('tc-profile-image', bytes)
}
/** Existing GDM images may exceed the shared profile image budget. Convert
 * them when the owner migrates; keep the legacy reference if unavailable. */
export async function migrateProfileImage(cid: string): Promise<string> {
  try {
    const bytes = await withTimeout(getBlob(cid), 5_000)
    if (await checkProfileImage(bytes)) return cid
    if (!sniffImage(bytes) || bytes.byteLength > 480 * 1024) return cid
    const converted = await makeProfileImage(bytes)
    return await withTimeout(images.publish('tc-profile-image', converted.bytes), 5_000)
  } catch { return cid }
}
export async function loadProfileImage(cid: string) {
  const bytes = await images.get(cid)
  return URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: sniffImage(bytes)! }))
}
/** Only a matching verified legacy profile authorizes the old image budget.
 * Check the shared format first, then retain the old JPEG/PNG/WebP fallback. */
export async function loadLegacyProfileImage(cid: string) {
  const bytes = await withTimeout(getImageBlob(cid), AVATAR_FETCH_TIMEOUT_MS)
  const checked = await checkProfileImage(bytes)
  const mime = checked?.mime ?? sniffImage(bytes)
  if (!mime || bytes.byteLength > 480 * 1024) throw new Error('Invalid legacy profile image')
  return URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime }))
}

export const profileLimits = {
  displayName: LIMITS.displayName, bio: LIMITS.bio, links: LIMITS.profileLinks,
  linkLabel: LIMITS.profileLinkLabel, linkUrl: LIMITS.url,
}
export const validateProfileLinks = (links: ProfileLink[]) => validProfileLinks(links, true)

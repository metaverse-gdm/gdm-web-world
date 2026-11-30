import type { Catalog } from '../catalogStore'
import type { Runtime } from '../runtime'
import { loadMediaImage, saveMediaImage } from '../thumbnails'
import { LIMITS, validProfileLinks } from '../wires'
import type { MemberView, ProfileLink, ProfilePatch, ProfileView } from './types'

// Accept a catalog snapshot for pure projections (e.g. MCP and activity).
export type ProfileSource = Pick<Runtime, 'getCatalog'> | Pick<Catalog, 'profiles' | 'roles'>
const catalogOf = (source: ProfileSource) => 'getCatalog' in source ? source.getCatalog() : source

export function getProfile(did: string, source: ProfileSource): ProfileView | undefined {
  const record = catalogOf(source).profiles.get(did)
  if (!record) return
  const { displayName, bio, avatarCid, links, updatedAt } = record
  return { did, displayName, bio, imageCid: avatarCid, links, updatedAt }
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
  await runtime.saveProfile({ displayName, bio: patch.bio ?? profile?.bio ?? '',
    ...(patch.imageCid !== undefined ? { avatarCid: patch.imageCid } : {}),
    ...(patch.links !== undefined ? { links: patch.links } : {}) })
}

// GDM does not store color or emoji. Keep the existing image processing,
// storage, and limits until the profile backend itself changes.
export const uploadProfileImage = (file: File) => saveMediaImage(file)
export const loadProfileImage = (cid: string) => loadMediaImage(cid)

export const profileLimits = {
  displayName: LIMITS.displayName, bio: LIMITS.bio, links: LIMITS.profileLinks,
  linkLabel: LIMITS.profileLinkLabel, linkUrl: LIMITS.url,
}
export const validateProfileLinks = (links: ProfileLink[]) => validProfileLinks(links, true)

import type { VaultAdapter } from '@tik-choco/mistvault'
import { ROOT_ADMIN_DIDS } from '../../config'
import { mediaAccess, readAdultSettings } from '../adultContent'
import type { AdultSettings } from '../adultContent'
import { deriveCatalog } from '../catalogStore'
import type { Catalog } from '../catalogStore'
import { coverFor } from '../cover'
import { imageStored, wasFetched } from '../imageBlobs'
import { SKILL_BLOB_NAME } from '../library/runtime'
import { isSkillFile } from '../library/seal'
import { isPinnedBlob } from '../mistClient'
import { imageType, MEDIA_BYTES } from '../thumbnails'
import { isObject } from '../wires'
import type { CatalogRecord, ProjectRecord } from '../wires'
import { createBlobCopies, isBlobCid } from './blobCopies'
import type { VaultCatalogSnapshot } from './catalogAdapter'

const KEY = 'gdm-world:vault-images:v1'
export const IMAGE_BLOB_NAMES = ['gdm-world-thumbnail', 'gdm-world-media', 'tc-profile-image']
/** Everything the shared vault keeps next to the records: published images and skill files. */
const SHARED_BLOB_NAMES = [...IMAGE_BLOB_NAMES, SKILL_BLOB_NAME]
export const isStoredImage = (bytes: Uint8Array) => bytes.byteLength <= MEDIA_BYTES && !!imageType(bytes)

type ImageCatalog = Pick<Catalog, 'projects' | 'sealed' | 'profiles' | 'groups' | 'library'> & { sharedImages: Iterable<unknown> }

const projectImages = (project: ProjectRecord) => [coverFor(project).cid, project.thumbnailCid,
  ...(project.media ?? []).flatMap(item => 'cid' in item ? [item.thumb, item.cid] : [])]

/** Every image and skill file the published catalog refers to, with the ones seen first at the front. */
function publishedImages({ projects, sealed, profiles, groups, library, sharedImages }: ImageCatalog): string[] {
  return [...new Set([
    ...[...projects.values()].map(project => coverFor(project).cid),
    ...sharedImages,
    ...[...profiles.values()].map(profile => profile.avatarCid),
    ...[...groups.values()].map(group => group.record.avatarCid),
    ...[...projects.values()].flatMap(projectImages),
    // Files of group-only skills are encrypted, so the public vault can keep them too.
    // The same goes for the images of works that are not public.
    ...[...sealed?.projects.values() ?? []].flatMap(record => record.files ?? []),
    ...[...library?.skills.values() ?? []].map(skill => skill.file),
  ])].filter(isBlobCid)
}

function sharedImage(raw: string): unknown {
  try {
    const envelope: unknown = JSON.parse(raw)
    return isObject(envelope) && isObject(envelope.body) ? envelope.body.imageCid : undefined
  } catch { return undefined }
}

function snapshotImages({ records }: VaultCatalogSnapshot) {
  const signed = records.filter((record): record is CatalogRecord => typeof record !== 'string')
  const shared = records.filter(record => typeof record === 'string')
  return publishedImages({ ...deriveCatalog(signed, ROOT_ADMIN_DIDS, Date.now()), sharedImages: shared.map(sharedImage) })
}

/** Images of adult works are not loaded until the viewer has declared their age. */
function withheldImages(projects: Iterable<ProjectRecord>, settings: AdultSettings) {
  const open = new Set<unknown>()
  const blocked = new Set<unknown>()
  for (const project of projects) {
    const target = mediaAccess(project, settings) === 'blocked' ? blocked : open
    for (const cid of projectImages(project)) target.add(cid)
  }
  for (const cid of open) blocked.delete(cid)
  return blocked
}

/**
 * Keeps the published images in the shared vault next to the records that refer to them.
 * Uploads are pinned only in the uploader's browser; without this copy they disappear for
 * everyone else as soon as that browser closes.
 */
export function createCatalogImages(options: { catalog(): Catalog; foundUploads(): void }) {
  const copies = createBlobCopies({ key: KEY, names: SHARED_BLOB_NAMES,
    accepts: bytes => isStoredImage(bytes) || bytes.byteLength <= MEDIA_BYTES && isSkillFile(bytes) })
  const uploads = new Set<string>()
  const checked = new Set<string>()
  let current: string[] = []

  const parts: NonNullable<VaultAdapter<VaultCatalogSnapshot>['parts']> = {
    maxBytes: MEDIA_BYTES,
    // Records carry no image sizes; `read` enforces the limit on the actual bytes.
    list: state => snapshotImages(state).map(id => ({ id, size: 0 })),
    has: async id => uploads.has(id) || await copies.has(id)
      || withheldImages(options.catalog().projects.values(), readAdultSettings()).has(id),
    read: async id => uploads.has(id) || wasFetched(id) || await copies.has(id) ? copies.read(id) : null,
    async write(id, bytes) {
      await copies.write(id, bytes)
      imageStored(id)
    },
  }

  return {
    parts,
    /** An uploader saves their images even when another browser is the elected writer. */
    hasUploads: () => current.some(cid => uploads.has(cid)),
    update(catalog: Catalog) {
      current = publishedImages({ ...catalog, sharedImages: [...catalog.sharedProfiles?.values() ?? []].map(body => body.imageCid) })
      const unchecked = current.filter(cid => !checked.has(cid))
      if (!unchecked.length) return
      for (const cid of unchecked) checked.add(cid)
      void Promise.all(unchecked.map(async cid => {
        try { if (await isPinnedBlob(cid)) uploads.add(cid) }
        catch { checked.delete(cid) }
      })).then(() => { if (unchecked.some(cid => uploads.has(cid))) options.foundUploads() })
    },
  }
}

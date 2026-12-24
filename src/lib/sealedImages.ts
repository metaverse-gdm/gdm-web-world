import { getImageBlob, isSealedImage } from './imageBlobs'
import { packFile } from './library/seal'
import { SKILL_BLOB_NAME } from './library/runtime'
import { pinBlob } from './mistClient'
import { projectImageCids } from './wires'
import type { ProjectFields } from './wires'

const UNREADABLE = '画像を読み込めませんでした。時間をおいてもう一度お試しください。'

function replaceImages(fields: ProjectFields, cids: ReadonlyMap<string, string>): ProjectFields {
  const next = (cid: string) => cids.get(cid) ?? cid
  return { ...fields,
    ...(fields.thumbnailCid !== undefined && { thumbnailCid: next(fields.thumbnailCid) }),
    ...(fields.media && { media: fields.media.map(item => 'cid' in item
      ? { cid: next(item.cid), ...(item.thumb !== undefined && { thumb: next(item.thumb) }) } : item) }) }
}
async function readImage(cid: string) {
  try { return await getImageBlob(cid) } catch { throw new Error(UNREADABLE) }
}

/**
 * Stores an encrypted copy of every image. Images already encrypted for the previous version, listed
 * in `known`, are kept as they are. The uploader's readable copy is never referred to by any record.
 */
export async function sealImages(fields: ProjectFields, known: Readonly<Record<string, string>> = {}) {
  const cids = new Map<string, string>()
  const keys: Record<string, string> = {}
  for (const cid of projectImageCids(fields)) {
    if (Object.hasOwn(known, cid)) { keys[cid] = known[cid]; continue }
    const { stored, key } = await packFile(await readImage(cid), true)
    const sealed = await pinBlob(SKILL_BLOB_NAME, stored)
    cids.set(cid, sealed)
    keys[sealed] = key!
  }
  return { fields: replaceImages(fields, cids), keys, files: Object.keys(keys) }
}

/** Replaces the encrypted images of a work that is becoming public with readable ones. */
export async function unsealImages(fields: ProjectFields): Promise<ProjectFields> {
  const cids = new Map<string, string>()
  const thumbs = new Set([fields.thumbnailCid, ...(fields.media ?? []).map(item => 'cid' in item ? item.thumb : undefined)])
  for (const cid of projectImageCids(fields)) {
    if (isSealedImage(cid)) cids.set(cid, await pinBlob(thumbs.has(cid) ? 'gdm-world-thumbnail' : 'gdm-world-media', await readImage(cid)))
  }
  return cids.size ? replaceImages(fields, cids) : fields
}

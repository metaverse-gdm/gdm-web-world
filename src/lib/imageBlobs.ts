import { isSkillFile, unpackFile } from './library/seal'
import { getBlob } from './mistClient'

/** A vault restore can deliver an image after the peers were asked in vain. */
const VAULT_WAIT_MS = 60_000
const waiting = new Map<string, Set<() => void>>()

/** Runs when the vault has written this image to local storage. */
export function onImageStored(cid: string, callback: () => void) {
  const callbacks = waiting.get(cid) ?? new Set()
  waiting.set(cid, callbacks)
  callbacks.add(callback)
  return () => {
    callbacks.delete(callback)
    if (!callbacks.size && waiting.get(cid) === callbacks) waiting.delete(cid)
  }
}

export function imageStored(cid: string) {
  for (const callback of [...waiting.get(cid) ?? []]) callback()
}

const fetched = new Set<string>()
/** Images this session already read, so a writer can also keep copies it got from peers. */
export const wasFetched = (cid: string) => fetched.has(cid)

/** Keys of encrypted images, by content ID. Several can be claimed for one image; only the right one opens it. */
const imageKeys = new Map<string, Set<string>>()
export function addImageKeys(keys: Readonly<Record<string, string>>) {
  for (const [cid, key] of Object.entries(keys)) imageKeys.set(cid, (imageKeys.get(cid) ?? new Set()).add(key))
}
export const isSealedImage = (cid: string) => imageKeys.has(cid)

async function readable(cid: string, bytes: Uint8Array) {
  const keys = imageKeys.get(cid)
  // A key claimed for a public image must not make that image unreadable.
  if (!keys || !isSkillFile(bytes)) return bytes
  for (const key of keys) {
    try { return await unpackFile(bytes, key) } catch { /* Not the key of this image. */ }
  }
  throw new Error('No key opens this image')
}

/** Reads an uploaded image from local storage, a peer, or the vault, whichever has it first. */
export function getImageBlob(cid: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = () => { clearTimeout(timer); off() }
    const succeed = (bytes: Uint8Array) => { finish(); fetched.add(cid); readable(cid, bytes).then(resolve, reject) }
    const off = onImageStored(cid, () => { getBlob(cid).then(succeed, () => {}) })
    getBlob(cid).then(succeed, error => {
      timer = setTimeout(() => { finish(); reject(error) }, VAULT_WAIT_MS)
    })
  })
}

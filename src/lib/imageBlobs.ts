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

/** Reads an uploaded image from local storage, a peer, or the vault, whichever has it first. */
export function getImageBlob(cid: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = () => { clearTimeout(timer); off() }
    const succeed = (bytes: Uint8Array) => { finish(); fetched.add(cid); resolve(bytes) }
    const off = onImageStored(cid, () => { getBlob(cid).then(succeed, () => {}) })
    getBlob(cid).then(succeed, error => {
      timer = setTimeout(() => { finish(); reject(error) }, VAULT_WAIT_MS)
    })
  })
}

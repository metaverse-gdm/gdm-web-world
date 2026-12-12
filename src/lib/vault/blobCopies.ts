import { withTimeout } from '@tik-choco/mistseed/avatar/core'
import { addBlob, getBlob, opfsReplica } from '../mistClient'

const CID = /^b[a-z2-7]{40,120}$/
export const isBlobCid = (value: unknown): value is string => typeof value === 'string' && CID.test(value)

/**
 * Moves content-addressed blobs between this browser and a vault. A content ID covers the stored
 * name, so a copy must be added under the name its author used to get the same ID again.
 */
export function createBlobCopies({ key, names, accepts, timeout = 5_000, keep = addBlob }: {
  key: string; names: readonly string[]; accepts(bytes: Uint8Array): boolean; timeout?: number
  /** How a restored copy is stored; pin copies this person still has to publish. */
  keep?: typeof addBlob
}) {
  const replica = opfsReplica(key)
  const restored = new Set<string>()
  const ready = replica.read().then(raw => {
    const saved: unknown = JSON.parse(raw ?? '[]')
    if (Array.isArray(saved)) for (const cid of saved) if (isBlobCid(cid)) restored.add(cid)
  }).catch(() => { /* The vault copies are fetched again. */ })
  let writes = Promise.resolve()

  function save() {
    writes = writes.then(() => replica.write(JSON.stringify([...restored]))).catch(() => { /* Fetched again next time. */ })
  }
  async function matches(cid: string, bytes: Uint8Array, add = addBlob) {
    if (!bytes.byteLength || !accepts(bytes)) return false
    for (const name of names) if (await add(name, new Uint8Array(bytes)) === cid) return true
    return false
  }
  return {
    async has(cid: string) {
      await ready
      return restored.has(cid)
    },
    /** Only for copies expected in this browser: a checkpoint must not wait for absent peers. */
    async read(cid: string) {
      await ready
      try {
        const bytes = await withTimeout(getBlob(cid), timeout)
        if (await matches(cid, bytes)) return bytes
      } catch { /* The browser may have evicted it. */ }
      if (restored.delete(cid)) save()
      return null
    },
    async write(cid: string, bytes: Uint8Array) {
      if (!await matches(cid, bytes, keep)) throw new Error('Vault copy does not match its content ID')
      restored.add(cid)
      save()
    },
  }
}

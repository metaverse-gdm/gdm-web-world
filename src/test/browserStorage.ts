import { createHash } from 'node:crypto'

/** Content storage of one browser. Like mistlib, the content ID covers the stored name. */
export function createBrowserStorage() {
  const blobs = new Map<string, Uint8Array>()
  const pinned = new Set<string>()
  const values = new Map<string, string>()
  const add = async (name: string, bytes: Uint8Array) => {
    const digest = createHash('sha256').update(name + '\0').update(bytes).digest('hex')
    const cid = 'b' + digest.replace(/[0189]/g, digit => ({ 0: 'g', 1: 'h', 8: 'i', 9: 'j' })[digit]!)
    blobs.set(cid, new Uint8Array(bytes))
    return cid
  }
  return {
    blobs, pinned,
    addBlob: add,
    async pinBlob(name: string, bytes: Uint8Array) {
      const cid = await add(name, bytes)
      pinned.add(cid)
      return cid
    },
    isPinnedBlob: async (cid: string) => pinned.has(cid),
    async getBlob(cid: string) {
      const bytes = blobs.get(cid)
      if (!bytes) throw new Error('No peer has this blob')
      return bytes
    },
    opfsReplica: (key: string) => ({
      read: async () => values.get(key) ?? null,
      write: async (value: string) => { values.set(key, value) },
    }),
  }
}
export const webp = (fill: number, size = 64) => {
  const bytes = new Uint8Array(size).fill(fill)
  bytes.set(new TextEncoder().encode('RIFF'))
  bytes.set(new TextEncoder().encode('WEBP'), 8)
  return bytes
}

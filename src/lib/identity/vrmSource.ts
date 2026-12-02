import { createAvatarSource } from '@tik-choco/mistseed/avatar'
import { AVATAR_FETCH_TIMEOUT_MS, parseAvatarRef, unsealAvatar, withTimeout } from '@tik-choco/mistseed/avatar/core'
import { getBlob } from '../mistClient'
import { modelDigest } from './vrmSettings'
import { parseVrmLicense, VRM_MAX_BYTES } from './vrmLicense'

export const PLAZA_VRM_MAX_BYTES = VRM_MAX_BYTES
export type VrmPolicy = { sha256?: string; attested?: boolean }

export function createVrmSource(fetch = getBlob, blocks: () => ReadonlySet<string> = () => new Set()) {
  function cache() {
    return createAvatarSource({
      fetch: async cid => {
        const bytes = await fetch(cid)
        // TCAV v1 adds a five-byte header, a 12-byte IV and a 16-byte authentication tag.
        if (!bytes.length || bytes.length > VRM_MAX_BYTES + 33) throw new Error('Avatar size limit')
        return bytes
      },
      networkEnabled: () => true, cacheBytes: 32 * 1024 * 1024, maxEntries: 12, timeoutMs: AVATAR_FETCH_TIMEOUT_MS,
    })
  }
  let source = cache()
  return {
    async get(ref: string, policy: VrmPolicy = {}) {
      const parsed = parseAvatarRef(ref)
      if (!parsed?.key || blocks().has(parsed.cid) || policy.sha256 && blocks().has(policy.sha256)) throw new Error('Unavailable avatar')
      const transfer = await source.get(parsed.cid)
      const bytes = new Uint8Array(await withTimeout(unsealAvatar(transfer, parsed.key), AVATAR_FETCH_TIMEOUT_MS))
      if (!bytes.length || bytes.length > VRM_MAX_BYTES) throw new Error('Avatar size limit')
      const sha256 = await modelDigest(bytes)
      if (blocks().has(parsed.cid) || blocks().has(sha256) || policy.sha256 && policy.sha256 !== sha256) throw new Error('Unavailable avatar')
      const license = parseVrmLicense(bytes)
      if (!license.version || license.verdict !== 'redistributable' && !policy.attested) throw new Error('Avatar rights unconfirmed')
      return { bytes, license, sha256 }
    },
    clear() { source.clear(); source = cache() },
  }
}

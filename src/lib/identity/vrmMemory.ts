import { parseAvatarRef } from '@tik-choco/mistseed/avatar/core'
import { isObject, validDate, validDid, validSha256 } from '../wires'

export const memoryKey = 'gdm-world:standin-vrms:1'
export type RememberedVrm = { vrmRef: string; ts: number; digest: string; sha256: string; attested: boolean }
export function readMemory(fallback = new Map<string, RememberedVrm>()) {
  const memory = new Map<string, RememberedVrm>()
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(memoryKey) ?? '[]')
    const revoked = withdrawals()
    if (Array.isArray(rows)) for (const row of rows) {
      if (!isObject(row) || !validDid(row.did) || !validDate(row.ts) || row.ts > Date.now() + 120_000
        || !validSha256(row.sha256) || !validSha256(row.digest) || typeof row.attested !== 'boolean'
        || typeof row.vrmRef !== 'string' || !parseAvatarRef(row.vrmRef)?.key || row.ts <= (revoked.get(row.did) ?? 0)) continue
      const old = memory.get(row.did)
      if (!old || row.ts > old.ts || row.ts === old.ts && row.digest > old.digest) {
        memory.set(row.did, { ts: row.ts, digest: row.digest, vrmRef: row.vrmRef, sha256: row.sha256, attested: row.attested })
      }
    }
  } catch { return fallback }
  return boundedMemory(memory)
}

function boundedMemory(memory: Map<string, RememberedVrm>) {
  return new Map([...memory].sort((a, b) => b[1].ts - a[1].ts).slice(0, 64))
}
export function writeMemory(memory: Map<string, RememberedVrm>) {
  const bounded = boundedMemory(memory)
  try { localStorage.setItem(memoryKey, JSON.stringify([...bounded].map(([did, row]) => ({ did, ...row })))) } catch { /* Session only. */ }
  return bounded
}

// A withdrawal must survive reload for the short period in which either signed
// frame can be replayed. These markers contain neither a model identifier nor a key.
export const withdrawalKey = 'gdm-world:vrm-withdrawals:1'
export function withdrawals() {
  const result = new Map<string, number>()
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(withdrawalKey) ?? '[]')
    if (Array.isArray(rows)) for (const row of rows) {
      if (Array.isArray(row) && validDid(row[0]) && validDate(row[1]) && row[1] > Date.now() - 120_000
        && row[1] <= Date.now() + 120_000) result.set(row[0], Math.max(row[1], result.get(row[0]) ?? 0))
    }
  } catch { /* The live rights map still enforces ordering. */ }
  return result
}
export function recordWithdrawal(did: string, ts: number) {
  const recent = withdrawals()
  recent.set(did, Math.max(ts, recent.get(did) ?? 0))
  try { localStorage.setItem(withdrawalKey, JSON.stringify([...recent].sort((a, b) => b[1] - a[1]).slice(0, 64))) } catch { /* Session only. */ }
}

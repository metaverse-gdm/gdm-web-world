import type { VaultAdapter } from '@tik-choco/mistvault'
import { PROFILE_ENVELOPE_MAX_BYTES } from '@tik-choco/mistseed/profile'
import { APP_ID } from '../../config'
import { mergeRecords } from '../catalogStore'
import { hasOnly, isCatalog, isObject, readRecord } from '../wires'
import type { CatalogRecord } from '../wires'

export type CatalogSnapshot = { v: 1; records: CatalogRecord[] }
/** Keep the existing checkpoint envelope; old readers skip unrecognized items. */
export type VaultCatalogSnapshot = { v: 1; records: (CatalogRecord | string)[] }
type CatalogSource = {
  get(): CatalogRecord[]
  merge(records: CatalogRecord[]): unknown
  subscribe(cb: () => void): () => void
}
type ProfileSource = {
  ready: Promise<void>
  snapshot(): string[]
  receiveMany(raws: readonly string[]): Promise<void>
  subscribe(cb: () => void): () => void
}

export function parseCatalogSnapshot(value: unknown): CatalogSnapshot {
  if (!isObject(value) || !hasOnly(value, ['v', 'records']) || value.v !== 1 || !Array.isArray(value.records)) {
    throw new Error('Invalid catalog checkpoint envelope')
  }
  const records: CatalogRecord[] = []
  for (const raw of value.records) {
    const record = readRecord(raw)
    if (record && isCatalog(record)) records.push(record)
  }
  return { v: 1, records: mergeRecords([], records) }
}

export function createCatalogAdapter(source: CatalogSource, ready: Promise<void> = Promise.resolve(), profiles?: ProfileSource,
  parts?: VaultAdapter<VaultCatalogSnapshot>['parts']): VaultAdapter<VaultCatalogSnapshot> {
  const legacy = (value: VaultCatalogSnapshot) => value.records.filter((record): record is CatalogRecord => typeof record !== 'string')
  const shared = (value: VaultCatalogSnapshot) => value.records.filter((record): record is string => typeof record === 'string')
  const unique = (raw: string[]) => [...new Set(raw)].sort()
  return {
    app: APP_ID,
    schema: 'gdm-world.catalog.v1',
    ...(parts && { parts }),
    async snapshot() {
      await ready
      await profiles?.ready
      return { v: 1, records: [...source.get(), ...unique(profiles?.snapshot() ?? [])] }
    },
    parse(value) {
      const catalog = parseCatalogSnapshot(value)
      // Vault parsing is synchronous. Keep bounded raw profile candidates
      // separate until apply() can verify them with mistseed asynchronously.
      const raw = profiles && isObject(value) && Array.isArray(value.records) ? value.records.filter((record): record is string =>
        typeof record === 'string' && new TextEncoder().encode(record).byteLength <= PROFILE_ENVELOPE_MAX_BYTES) : []
      return { v: 1, records: [...catalog.records, ...unique(raw)] }
    },
    merge: (local, remote) => ({ v: 1, records: [...mergeRecords(legacy(local), legacy(remote)), ...unique([...shared(local), ...shared(remote)])] }),
    // Re-union with live state, preserving edits that arrived during restore.
    async apply(next) {
      // Apply the v2 winners before legacy approval/profile records can trigger
      // owner-side migration of the restored v1 copy.
      await profiles?.receiveMany(shared(next))
      source.merge(legacy(next))
    },
    subscribe(cb) {
      const offCatalog = source.subscribe(cb)
      const offProfiles = profiles?.subscribe(cb)
      return () => { offCatalog(); offProfiles?.() }
    },
  }
}

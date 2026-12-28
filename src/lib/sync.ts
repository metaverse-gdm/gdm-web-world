import type { DidIdentity } from '../crypto/didIdentity'
import { retainedStatsDay } from './statsDays'
import { isLibrary, isReaction, LIMITS, makeWire, readRecord } from './wires'
import type { Verified, VerifiedRecord, WirePayload } from './wires'

const encode = new TextEncoder()
/** Optional keys added after legacy peers' strict field allowlists; such records are sent alone. */
const NEWER_KEYS: Partial<Record<VerifiedRecord['type'], readonly string[]>> = {
  'gdmw:project-upsert': ['gameUrl', 'highlights', 'bgmUrl', 'kind', 'vrchatWorld', 'contentRating', 'reviewQuestion'],
  'gdmw:profile': ['links'],
}
/** Types added after legacy peers' strict type allowlists; records are sent alone.
 * Presence is also new, but is never a record and travels only as a standalone wire. */
const NEWER_TYPES: ReadonlySet<WirePayload['type']> = new Set(['gdmw:project-sealed', 'gdmw:review-sealed', 'gdmw:status', 'gdmw:presence', 'gdmw:standin', 'gdmw:standin-note', 'gdmw:standin-note-delete', 'gdmw:avatar-rights', 'gdmw:avatar-block'])
const sentAlone = (record: VerifiedRecord) => isReaction(record) || isLibrary(record) || NEWER_TYPES.has(record.type)
  || (NEWER_KEYS[record.type]?.some(key => key in record) ?? false)
export function encodeFrame(value: unknown) {
  return encode.encode(JSON.stringify(value))
}
export function decodeFrame(value: unknown): unknown {
  if (!(value instanceof Uint8Array) && !(value instanceof ArrayBuffer)) return undefined
  if (value.byteLength > LIMITS.wireBytes) return undefined
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(value)) }
  catch { return undefined }
}

function* chunks<T>(values: readonly T[], count: number) {
  for (let index = 0; index < values.length; index += count) yield values.slice(index, index + count)
}

export function* recordChunks(records: readonly VerifiedRecord[]) {
  const overhead = 1024 // Signed envelope, delegation and array delimiters.
  let batch: VerifiedRecord[] = []
  let bytes = overhead
  for (const record of records) {
    const size = encodeFrame(record).length + 1
    if (batch.length && (bytes + size > LIMITS.wireBytes || batch.length === LIMITS.syncRecords)) {
      yield batch
      batch = []
      bytes = overhead
    }
    if (size + overhead > LIMITS.wireBytes) continue
    batch.push(record)
    bytes += size
  }
  if (batch.length) yield batch
}

export function createHistorySync(options: {
  identity: DidIdentity
  snapshot: () => readonly VerifiedRecord[]
  has: (key: string) => boolean
  receive: (records: readonly VerifiedRecord[], live: boolean) => void
  send: (to: string | null, wire: Verified) => void
  isPeer: (id: string) => boolean
  /** Called with the announced keys this device lacks, before they are requested. */
  digest?: (from: string, wire: Extract<Verified, { type: 'gdmw:sync-digest' }>, missing: readonly string[]) => void
  /** Called with the signatures of a history batch once it has been handled. Records that could not be read are left out. */
  received?: (signatures: readonly string[]) => void
}) {
  async function send(to: string | null, payload: WirePayload) {
    const identity = options.identity
    const wire = await makeWire(identity, payload)
    if (options.identity === identity && (to === null || options.isPeer(to))) options.send(to, wire)
  }
  async function list(to: string | null) {
    const keys: string[] = []
    const stats: { signature: string; day: string }[] = []
    const now = Date.now()
    for (const record of options.snapshot()) {
      if (record.type !== 'gdmw:stats') keys.push(record.signature)
      else if (retainedStatsDay(record.day, now)) stats.push(record)
    }
    for (const chunk of chunks(keys.sort(), LIMITS.syncKeys)) {
      if (to !== null && !options.isPeer(to)) return
      await send(to, { type: 'gdmw:sync-digest', keys: chunk })
    }
    for (const chunk of chunks(stats, LIMITS.syncKeys)) {
      if (to !== null && !options.isPeer(to)) return
      await send(to, { type: 'gdmw:sync-digest', keys: chunk.map(record => record.signature), statsDays: chunk.map(record => record.day) })
    }
  }
  let listing: Promise<void> = Promise.resolve()
  /** One listing at a time: receivers tell where a listing ends by its order, so two must not be mixed. */
  function announce(to: string | null) {
    const next = listing.then(() => list(to))
    listing = next.catch(() => {})
    return next
  }
  async function handle(from: string, wire: Verified) {
    if (wire.type === 'gdmw:sync-digest') {
      const now = Date.now()
      const eligible = wire.keys.filter((key, index) => !options.has(key)
        && (!wire.statsDays || retainedStatsDay(wire.statsDays[index], now)))
      const keys = [...new Set(eligible)]
      options.digest?.(from, wire, keys)
      if (keys.length) await send(from, { type: 'gdmw:sync-want', keys })
    } else if (wire.type === 'gdmw:sync-want') {
      const wanted = new Set(wire.keys)
      const selected = options.snapshot().filter(record => wanted.has(record.signature))
      // Keep legacy catalog/request replies readable by peers that predate stats.
      for (const group of [selected.filter(record => record.type !== 'gdmw:stats' && !sentAlone(record)), selected.filter(record => record.type === 'gdmw:stats')]) {
        for (const records of recordChunks(group.filter(record => record.type !== 'gdmw:stats' || retainedStatsDay(record.day, Date.now())))) {
          if (!options.isPeer(from)) return
          await send(from, { type: 'gdmw:sync-records', records })
        }
      }
      // Legacy validators reject entire batches containing unknown types or fields.
      // Deliver those as individual, already signed records instead.
      for (const record of selected.filter(sentAlone)) {
        if (!options.isPeer(from)) return
        options.send(from, record)
      }
    } else if (wire.type === 'gdmw:sync-records') {
      const accepted: VerifiedRecord[] = []
      const seen = new Set<string>()
      for (const raw of wire.records) {
        if (seen.has(raw.signature) || options.has(raw.signature)) continue
        const record = readRecord(raw)
        if (record) { accepted.push(record); seen.add(record.signature) }
      }
      options.receive(accepted, false)
      options.received?.(wire.records.map(record => record.signature).filter(key => seen.has(key) || options.has(key)))
    }
  }
  return { announce, handle }
}

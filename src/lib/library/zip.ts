export type ZipFile = { path: string; bytes: Uint8Array }

/** Limits for archives that come from outside: small, and never unpacked without a cap. */
const MAX_FILES = 200
const MAX_UNPACKED = 4 * 1024 * 1024
const UTF8 = 0x0800
const decoder = new TextDecoder('utf-8', { fatal: true })
const encoder = new TextEncoder()

const table = Uint32Array.from({ length: 256 }, (_, byte) => {
  for (let bit = 0; bit < 8; bit++) byte = byte & 1 ? 0xedb88320 ^ (byte >>> 1) : byte >>> 1
  return byte
})
function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream, limit: number) {
  const writer = stream.writable.getWriter()
  // Failures surface through the reader below.
  void writer.write(new Uint8Array(bytes)).catch(() => {})
  void writer.close().catch(() => {})
  const reader = (stream.readable as ReadableStream<Uint8Array>).getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit) { void reader.cancel().catch(() => {}); throw new Error('Archive is too large') }
    chunks.push(value)
  }
  const result = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length }
  return result
}

/** A relative path that stays inside the folder it is unpacked into, on every system. */
const safePath = (path: string) => path.length <= 200 && !/[\\:\p{Cc}]/u.test(path)
  && path.split('/').every(part => part !== '' && part !== '.' && part !== '..')

export async function readZip(bytes: Uint8Array): Promise<ZipFile[]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = bytes.length - 22
  while (end >= Math.max(0, bytes.length - 22 - 0xffff) && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw new Error('Not a ZIP file')
  const count = view.getUint16(end + 10, true)
  if (count > MAX_FILES) throw new Error('Too many files')
  let at = view.getUint32(end + 16, true)
  const files: ZipFile[] = []
  const seen = new Set<string>()
  let total = 0
  for (let index = 0; index < count; index++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('Damaged ZIP file')
    const flags = view.getUint16(at + 8, true)
    const method = view.getUint16(at + 10, true)
    const crc = view.getUint32(at + 16, true)
    const packed = view.getUint32(at + 20, true)
    const size = view.getUint32(at + 24, true)
    const nameLength = view.getUint16(at + 28, true)
    const local = view.getUint32(at + 42, true)
    const path = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength))
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
    if (path.endsWith('/')) continue
    if (!safePath(path) || seen.has(path)) throw new Error('Unsafe path in ZIP file')
    seen.add(path)
    total += size
    if (flags & 1 || method !== 0 && method !== 8 || total > MAX_UNPACKED) throw new Error('Unsupported ZIP file')
    if (view.getUint32(local, true) !== 0x04034b50) throw new Error('Damaged ZIP file')
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    if (start + packed > bytes.length) throw new Error('Damaged ZIP file')
    const raw = bytes.slice(start, start + packed)
    const content = method === 0 ? raw : await pipe(raw, new DecompressionStream('deflate-raw'), size)
    if (content.length !== size || crc32(content) !== crc) throw new Error('Damaged ZIP file')
    files.push({ path, bytes: content })
  }
  return files
}

export async function writeZip(files: readonly ZipFile[]): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  const directory: Uint8Array[] = []
  let offset = 0
  for (const { path, bytes } of files) {
    const name = encoder.encode(path)
    const packed = await pipe(bytes, new CompressionStream('deflate-raw'), Infinity)
    const data = packed.length < bytes.length ? packed : bytes
    const common = new Uint8Array(26)
    const fields = new DataView(common.buffer)
    fields.setUint16(0, 20, true)
    fields.setUint16(2, UTF8, true)
    fields.setUint16(4, data === packed ? 8 : 0, true)
    // 1980-01-01: archives with the same contents are the same bytes.
    fields.setUint16(8, 0x21, true)
    fields.setUint32(10, crc32(bytes), true)
    fields.setUint32(14, data.length, true)
    fields.setUint32(18, bytes.length, true)
    fields.setUint16(22, name.length, true)
    const local = new Uint8Array(30 + name.length)
    local.set([0x50, 0x4b, 3, 4])
    local.set(common, 4)
    local.set(name, 30)
    const central = new Uint8Array(46 + name.length)
    central.set([0x50, 0x4b, 1, 2, 20, 0])
    central.set(common, 6)
    new DataView(central.buffer).setUint32(42, offset, true)
    central.set(name, 46)
    parts.push(local, data)
    directory.push(central)
    offset += local.length + data.length
  }
  const size = directory.reduce((sum, entry) => sum + entry.length, 0)
  const end = new Uint8Array(22)
  const fields = new DataView(end.buffer)
  fields.setUint32(0, 0x06054b50, true)
  fields.setUint16(8, files.length, true)
  fields.setUint16(10, files.length, true)
  fields.setUint32(12, size, true)
  fields.setUint32(16, offset, true)
  const all = [...parts, ...directory, end]
  const result = new Uint8Array(offset + size + 22)
  let at = 0
  for (const part of all) { result.set(part, at); at += part.length }
  return result
}

import { x25519 } from '@noble/curves/ed25519.js'
import { base64ToBytes, bytesToBase64, hex, toArrayBuffer } from '../../crypto/cryptoEncoding'
import type { DidIdentity } from '../../crypto/didIdentity'
import { stableStringify } from '../wireSign'
import type { LibraryGrant, Sealed } from '../wires'

/**
 * Group-only bodies travel over the public room and the public vault, so they are encrypted:
 * AES-256-GCM under a random group key, which is handed to each member device through
 * X25519 (ephemeral to static), HKDF-SHA-256 and AES-GCM. The surrounding record is signed as usual.
 */
const encoder = new TextEncoder()
const KEY_BYTES = 32

export const toBase64Url = (bytes: Uint8Array) => bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export function fromBase64Url(value: string) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  return base64ToBytes(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))
}
const random = (length: number) => crypto.getRandomValues(new Uint8Array(length))

async function hkdf(secret: Uint8Array, info: string, length: number) {
  const key = await crypto.subtle.importKey('raw', toArrayBuffer(secret), 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: encoder.encode(info) }, key, length * 8))
}
async function aes(mode: 'encrypt' | 'decrypt', key: Uint8Array, iv: Uint8Array, data: Uint8Array, aad: string) {
  const imported = await crypto.subtle.importKey('raw', toArrayBuffer(key), 'AES-GCM', false, [mode])
  return new Uint8Array(await crypto.subtle[mode](
    { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: encoder.encode(aad) }, imported, toArrayBuffer(data)))
}
export const sha256 = async (bytes: Uint8Array) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', toArrayBuffer(bytes))))

export type DeviceKey = { did: string; secret: Uint8Array; key: string }
/** Derived from the device's signing key, so there is no second secret to store or lose. */
export async function deviceKey(identity: DidIdentity): Promise<DeviceKey> {
  const pkcs8 = base64ToBytes(identity.privateKeyPkcs8)
  // RFC 8410: a fixed 16-byte header, then the 32-byte seed.
  if (pkcs8.length < 48) throw new Error('Unexpected Ed25519 key encoding')
  const secret = await hkdf(pkcs8.slice(16, 48), 'gdm-world/library/device-key/v1', KEY_BYTES)
  return { did: identity.did, secret, key: toBase64Url(x25519.getPublicKey(secret)) }
}

export type GroupKey = { groupId: string; keyId: string; bytes: Uint8Array }
async function keyIdOf(groupId: string, bytes: Uint8Array) {
  return hex(await hkdf(bytes, `gdm-world/library/key-id/v1 ${groupId}`, 16))
}
export async function createGroupKey(groupId: string): Promise<GroupKey> {
  const bytes = random(KEY_BYTES)
  return { groupId, keyId: await keyIdOf(groupId, bytes), bytes }
}

const wrapInfo = (groupId: string, keyId: string, epk: string, to: string, key: string) =>
  stableStringify(['gdm-world/library/wrap/v1', groupId, keyId, epk, to, key])

export async function wrapGroupKey(group: GroupKey, devices: readonly { did: string; key: string }[]): Promise<Pick<LibraryGrant, 'epk' | 'wraps'>> {
  const secret = x25519.utils.randomSecretKey()
  const epk = toBase64Url(x25519.getPublicKey(secret))
  const wraps: LibraryGrant['wraps'] = []
  for (const { did, key } of devices) {
    let shared: Uint8Array
    // A malformed public key must not keep the other members from getting theirs.
    try { shared = x25519.getSharedSecret(secret, fromBase64Url(key)) } catch { continue }
    const info = wrapInfo(group.groupId, group.keyId, epk, did, key)
    // The ephemeral secret makes this key and IV unique to one wrap.
    const material = await hkdf(shared, info, KEY_BYTES + 12)
    wraps.push({ to: did, box: toBase64Url(await aes('encrypt', material.slice(0, KEY_BYTES), material.slice(KEY_BYTES), group.bytes, info)) })
  }
  return { epk, wraps }
}

export async function unwrapGroupKey(grant: Pick<LibraryGrant, 'groupId' | 'keyId' | 'epk' | 'wraps'>, device: DeviceKey): Promise<GroupKey | undefined> {
  const { groupId, keyId, epk } = grant
  for (const wrap of grant.wraps) {
    if (wrap.to !== device.did) continue
    try {
      const info = wrapInfo(groupId, keyId, epk, device.did, device.key)
      const material = await hkdf(x25519.getSharedSecret(device.secret, fromBase64Url(epk)), info, KEY_BYTES + 12)
      const bytes = await aes('decrypt', material.slice(0, KEY_BYTES), material.slice(KEY_BYTES), fromBase64Url(wrap.box), info)
      // The ID commits to the key: two members can never be handed different keys under one ID.
      if (bytes.length === KEY_BYTES && await keyIdOf(groupId, bytes) === keyId) return { groupId, keyId, bytes }
    } catch { /* Not for this device, or damaged. */ }
  }
}

/** What a sealed body belongs to. It cannot be moved to another record, group or writer. */
export type SealContext = { type: string; id: string; parent?: string; fromId: string; createdAt: number }
const sealInfo = (group: { groupId: string; keyId: string }, { type, id, parent, fromId, createdAt }: SealContext) =>
  stableStringify(['gdm-world/library/body/v1', group.groupId, group.keyId, type, id, parent ?? null, fromId, createdAt])

export async function sealBody(group: GroupKey, context: SealContext, body: unknown): Promise<Sealed> {
  const iv = random(12)
  const data = await aes('encrypt', group.bytes, iv, encoder.encode(JSON.stringify(body)), sealInfo(group, context))
  return { groupId: group.groupId, keyId: group.keyId, iv: toBase64Url(iv), data: toBase64Url(data) }
}
export async function openBody(group: GroupKey, context: SealContext, sealed: Sealed): Promise<unknown> {
  const bytes = await aes('decrypt', group.bytes, fromBase64Url(sealed.iv), fromBase64Url(sealed.data), sealInfo(group, context))
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
}

/** Skill files are content-addressed blobs. The marker tells the shared vault what it is keeping. */
const FILE_MARK = encoder.encode('GDMSKL01')
const FILE_INFO = 'gdm-world/library/file/v1'
export const isSkillFile = (bytes: Uint8Array) => FILE_MARK.every((byte, index) => bytes[index] === byte)
function mark(bytes: Uint8Array) {
  const marked = new Uint8Array(FILE_MARK.length + bytes.length)
  marked.set(FILE_MARK)
  marked.set(bytes, FILE_MARK.length)
  return marked
}
export async function packFile(bytes: Uint8Array, secret: boolean): Promise<{ stored: Uint8Array; key?: string }> {
  if (!secret) return { stored: mark(bytes) }
  // One random key per file, so a fixed IV is never reused.
  const key = random(KEY_BYTES)
  return { stored: mark(await aes('encrypt', key, new Uint8Array(12), bytes, FILE_INFO)), key: toBase64Url(key) }
}
export async function unpackFile(stored: Uint8Array, key?: string) {
  if (!isSkillFile(stored)) throw new Error('Not a skill file')
  const bytes = stored.slice(FILE_MARK.length)
  return key === undefined ? bytes : aes('decrypt', fromBase64Url(key), new Uint8Array(12), bytes, FILE_INFO)
}

import { deriveAutoRoom } from '@tik-choco/mistvault'
import { expect, it } from 'vitest'
import { APP_ID, CATALOG_SCOPE_ID } from '../../config'

// Worlds already saved on escrow nodes are only reachable through the room derived
// from exactly these inputs with exactly this formula. A dependency upgrade must
// never change either; if this test fails, stop and keep the old derivation.
const encode = (value: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(value)

async function referenceEscrowRoom(app: string, scope: string): Promise<string> {
  const password = await crypto.subtle.importKey('raw', encode(`tc-escrow/v1\n${app}\n${scope}`), 'PBKDF2', false, ['deriveBits'])
  const master = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-256', salt: encode('tc-escrow/v1/salt'), iterations: 200000,
  }, password, 256)
  const ikm = await crypto.subtle.importKey('raw', master, 'HKDF', false, ['deriveBits'])
  const room = new Uint8Array(await crypto.subtle.deriveBits({
    name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: encode('tc-escrow/v1/room'),
  }, ikm, 96))
  return 'tce-' + Array.from(room, b => b.toString(16).padStart(2, '0')).join('')
}

it('keeps the app name and world catalog scope that saved worlds are stored under', () => {
  expect(APP_ID).toBe('gdm-world')
  expect(CATALOG_SCOPE_ID).toBe('gdm-world-catalog-0173ebadfb432886a12466acc316b3139b825c29')
})

it('derives the same escrow room for the world catalog as the original formula', async () => {
  const room = await deriveAutoRoom(APP_ID, CATALOG_SCOPE_ID)
  expect(room).toMatch(/^tce-[0-9a-f]{24}$/)
  expect(room).toBe(await referenceEscrowRoom(APP_ID, CATALOG_SCOPE_ID))
})

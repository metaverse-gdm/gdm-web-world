import { afterEach, expect, it, vi } from 'vitest'
import { approve, identities, revoke } from '../../test/fixtures'
import { deriveCatalog } from '../catalogStore'
import type { Runtime } from '../runtime'
import * as mistClient from '../mistClient'
import { loadLegacyProfileImage, loadProfileImage, migrateProfileImage } from './gdmBackend'
import { makeWire } from '../wires'
import { getDisplayName, getProfile, listMembers, saveDisplayNamePreference, updateMyProfile, uploadProfileImage } from './index'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('projects verified profiles into mistseed-style fields and keeps membership separate', async () => {
  const [admin, member, unnamed, removed, outsider] = await identities()
  const avatarCid = 'A'.repeat(32)
  const links = [{ url: 'https://example.com/', label: 'Portfolio' }]
  const catalog = deriveCatalog([
    await approve(admin, member, 'member', 10),
    await approve(admin, unnamed, 'member', 10),
    await approve(admin, removed, 'member', 10),
    await revoke(admin, removed, 30),
    await makeWire(member, { type: 'gdmw:profile', displayName: 'Member', bio: 'About', avatarCid, links, updatedAt: 20 }),
    await makeWire(admin, { type: 'gdmw:profile', displayName: 'Admin', updatedAt: 20 }),
    await makeWire(removed, { type: 'gdmw:profile', displayName: 'Removed', updatedAt: 20 }),
    await makeWire(outsider, { type: 'gdmw:profile', displayName: 'Outsider', updatedAt: 20 }),
  ], [admin.did], 100)
  const profile = getProfile(member.did, catalog)
  expect(profile).toEqual({ did: member.did, displayName: 'Member', bio: 'About', imageCid: avatarCid, links, updatedAt: 20, legacyImage: true })
  expect(profile?.color).toBeUndefined()
  expect(profile?.emoji).toBeUndefined()
  expect(profile).not.toHaveProperty('avatarCid')
  expect(profile).not.toHaveProperty('signature')
  expect(getProfile(admin.did, catalog)).toEqual({ did: admin.did, displayName: 'Admin', updatedAt: 20 })
  expect(getProfile(removed.did, catalog)).toBeUndefined()
  expect(getProfile(outsider.did, catalog)).toBeUndefined()
  expect(listMembers(catalog)).toEqual(expect.arrayContaining([
    { did: admin.did, role: 'admin', profile: getProfile(admin.did, catalog) },
    { did: member.did, role: 'member', profile },
    { did: unnamed.did, role: 'member', profile: undefined },
  ]))
  expect(listMembers(catalog)).toHaveLength(3)
})

it('forwards shared profile patches without overwriting fields that changed elsewhere', async () => {
  const [self] = await identities()
  const avatarCid = 'A'.repeat(32)
  const links = [{ url: 'https://example.com/' }]
  const record = await makeWire(self, { type: 'gdmw:profile', displayName: 'Current', bio: 'About', avatarCid, links, updatedAt: 20 })
  let catalog = deriveCatalog([record], [self.did], 100)
  const saveProfile = vi.fn<Runtime['saveProfile']>(async () => {})
  const runtime = {
    getCatalog: () => catalog, getSelf: () => ({ id: self.did }), saveProfile,
    displayNameFor: () => 'Request name',
  } as unknown as Runtime
  expect(getDisplayName(self.did, runtime)).toBe('Current')
  await updateMyProfile({ displayName: 'New', color: '#ff0000', emoji: '🌷' }, runtime)
  expect(saveProfile).toHaveBeenLastCalledWith({ displayName: 'New', color: '#ff0000', emoji: '🌷' })
  await updateMyProfile({ bio: '', imageCid: null, links: [] }, runtime)
  expect(saveProfile).toHaveBeenLastCalledWith({ bio: '', imageCid: null, links: [] })
  await updateMyProfile({ imageCid: avatarCid, links }, runtime)
  expect(saveProfile).toHaveBeenLastCalledWith({ imageCid: avatarCid, links })
  catalog = deriveCatalog([], [self.did], 100)
  expect(getProfile(self.did, runtime)).toBeUndefined()
  expect(getDisplayName(self.did, runtime)).toBe('Request name')
  await updateMyProfile({ bio: 'First bio' }, runtime)
  expect(saveProfile).toHaveBeenLastCalledWith({ displayName: 'Request name', bio: 'First bio' })
})

it('crops, resizes and pins new profile images using mistseed, and validates fetched assets', async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const webp = new TextEncoder().encode('RIFF0000WEBP')
  const file = new File([png], 'avatar.png', { type: 'image/png' })
  const drawImage = vi.fn()
  const close = vi.fn()
  const convertToBlob = vi.fn(async () => new Blob([webp], { type: 'image/webp' }))
  const bitmap = vi.fn().mockResolvedValueOnce({ width: 1200, height: 800, close })
    .mockResolvedValue({ width: 256, height: 256, close })
  vi.stubGlobal('createImageBitmap', bitmap)
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return { drawImage } }
    convertToBlob = convertToBlob
  })
  const cid = 'A'.repeat(32)
  const store = vi.spyOn(mistClient, 'pinBlob').mockResolvedValue(cid)
  const fetch = vi.spyOn(mistClient, 'getBlob').mockResolvedValue(webp)
  expect(await uploadProfileImage(file)).toBe(cid)
  expect(drawImage).toHaveBeenCalledWith(expect.objectContaining({ width: 1200 }), 200, 0, 800, 800, 0, 0, 256, 256)
  expect(convertToBlob).toHaveBeenCalledWith({ type: 'image/webp', quality: 0.9 })
  expect(store).toHaveBeenCalledExactlyOnceWith('tc-profile-image', webp)
  const objectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:valid')
  expect(await loadProfileImage(cid)).toBe('blob:valid')
  expect(objectUrl).toHaveBeenCalledOnce()
  fetch.mockResolvedValueOnce(new Uint8Array(128 * 1024 + 1))
  await expect(loadProfileImage(cid)).rejects.toThrow()
  bitmap.mockResolvedValueOnce({ width: 600, height: 600, close })
  await expect(loadProfileImage(cid)).rejects.toThrow()
  await expect(uploadProfileImage(new File(['not image'], 'image.png'))).rejects.toThrow()
  expect(objectUrl).toHaveBeenCalledOnce()
  expect(await migrateProfileImage(cid)).toBe(cid)
  fetch.mockRejectedValueOnce(new Error('Unavailable'))
  expect(await migrateProfileImage(cid)).toBe(cid)
  const oldBytes = new Uint8Array(200 * 1024)
  oldBytes.set(png)
  const newCid = 'B'.repeat(32)
  fetch.mockResolvedValueOnce(oldBytes)
  bitmap.mockResolvedValueOnce({ width: 1200, height: 800, close })
  store.mockResolvedValueOnce(newCid)
  expect(await migrateProfileImage(cid)).toBe(newCid)
  expect(store).toHaveBeenLastCalledWith('tc-profile-image', webp)
  bitmap.mockResolvedValueOnce({ width: 1600, height: 900, close })
  expect(await loadLegacyProfileImage(cid)).toBe('blob:valid')
  fetch.mockResolvedValueOnce(new Uint8Array(480 * 1024 + 1))
  await expect(loadLegacyProfileImage(cid)).rejects.toThrow()
})

it('keeps the local display-name preference path separate from signed profile writes', async () => {
  const saveDisplayName = vi.fn<Runtime['saveDisplayName']>(async () => {})
  const runtime = { saveDisplayName } as unknown as Runtime
  await saveDisplayNamePreference('', runtime)
  await saveDisplayNamePreference('Local name', runtime)
  expect(saveDisplayName.mock.calls).toEqual([[''], ['Local name']])
})

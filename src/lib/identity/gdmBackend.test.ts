import { afterEach, expect, it, vi } from 'vitest'
import { approve, identities, revoke } from '../../test/fixtures'
import { deriveCatalog } from '../catalogStore'
import type { Runtime } from '../runtime'
import * as thumbnails from '../thumbnails'
import { makeWire } from '../wires'
import { getDisplayName, getProfile, listMembers, saveDisplayNamePreference, updateMyProfile, uploadProfileImage } from './index'

afterEach(() => vi.restoreAllMocks())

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
  expect(profile).toEqual({ did: member.did, displayName: 'Member', bio: 'About', imageCid: avatarCid, links, updatedAt: 20 })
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

it('writes only supported fields, merging omitted required fields and preserving explicit clears', async () => {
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
  expect(saveProfile).toHaveBeenLastCalledWith({ displayName: 'New', bio: 'About' })
  await updateMyProfile({ bio: '', imageCid: null, links: [] }, runtime)
  expect(saveProfile).toHaveBeenLastCalledWith({ displayName: 'Current', bio: '', avatarCid: null, links: [] })
  await updateMyProfile({ imageCid: avatarCid, links }, runtime)
  expect(saveProfile).toHaveBeenLastCalledWith({ displayName: 'Current', bio: 'About', avatarCid, links })
  catalog = deriveCatalog([], [self.did], 100)
  expect(getProfile(self.did, runtime)).toBeUndefined()
  expect(getDisplayName(self.did, runtime)).toBe('Request name')
  await updateMyProfile({ bio: 'First bio' }, runtime)
  expect(saveProfile).toHaveBeenLastCalledWith({ displayName: 'Request name', bio: 'First bio' })
})

it('uses the existing media upload path unchanged', async () => {
  const file = new File(['image'], 'avatar.png', { type: 'image/png' })
  const upload = vi.spyOn(thumbnails, 'saveMediaImage').mockResolvedValue('image-cid')
  expect(await uploadProfileImage(file)).toBe('image-cid')
  expect(upload).toHaveBeenCalledExactlyOnceWith(file)
})

it('keeps the local display-name preference path separate from signed profile writes', async () => {
  const saveDisplayName = vi.fn<Runtime['saveDisplayName']>(async () => {})
  const runtime = { saveDisplayName } as unknown as Runtime
  await saveDisplayNamePreference('', runtime)
  await saveDisplayNamePreference('Local name', runtime)
  expect(saveDisplayName.mock.calls).toEqual([[''], ['Local name']])
})

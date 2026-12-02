import { expect, it, vi } from 'vitest'
import { buildAvatarMessage } from '@tik-choco/mistseed/profile'
import { formatAvatarRef, sealAvatar } from '@tik-choco/mistseed/avatar/core'
import { identities } from '../../test/fixtures'
import { glb, modernMeta, modernVrm, sealedRef } from '../../test/vrm'
import { modelDigest } from './vrmSettings'
import { createSharedAvatars, getVrmRef } from './sharedAvatars'
import { createVrmSource, PLAZA_VRM_MAX_BYTES } from './vrmSource'
import type { Role } from '../wires'

it('resolves only approved members with valid mistseed avatar refs', () => {
  const roles = new Map<string, Role>([['member', 'member'], ['absent', 'member'], ['invalid', 'member']])
  const ref = formatAvatarRef('avatar-cid', 'A'.repeat(43))
  const sharedAvatars = new Map([
    ['member', { vrmRef: ref }], ['invalid', { vrmRef: 'http://example.org/avatar' }], ['outsider', { vrmRef: ref }],
  ])
  expect(getVrmRef('member', { roles, sharedAvatars })).toBe(ref)
  expect(getVrmRef('absent', { roles, sharedAvatars })).toBeUndefined()
  expect(getVrmRef('invalid', { roles, sharedAvatars })).toBeUndefined()
  expect(getVrmRef('outsider', { roles, sharedAvatars })).toBeUndefined()
})

it('accepts only owner-verified, room-bound avatar announcements, not replays or older refs', async () => {
  const [member, outsider] = await identities()
  const changed = vi.fn()
  const avatars = createSharedAvatars(did => did === member.did, changed)
  const now = Date.now()
  const make = async (ref: string, ts: number, signer = member) => new TextEncoder().encode(JSON.stringify(
    await buildAvatarMessage(signer, { roomId: 'room', peerId: 'peer', now: ts, body: { vrmRef: ref } })))
  const newest = await make(sealedRef('new'), now)
  await avatars.receive(newest, 'wrong-room', 'peer', 'self')
  await avatars.receive(newest, 'room', 'wrong-peer', 'self')
  await avatars.receive(await make(sealedRef('outsider'), now, outsider), 'room', 'peer', 'self')
  await avatars.receive(await make('plaintext', now), 'room', 'peer', 'self')
  expect(avatars.bodies().size).toBe(0)
  await avatars.receive(newest, 'room', 'peer', 'self')
  await avatars.receive(newest, 'room', 'peer', 'self')
  await avatars.receive(await make(sealedRef('old'), now - 1), 'room', 'peer', 'self')
  expect(avatars.bodies().get(member.did)).toEqual({ vrmRef: sealedRef('new') })
  expect(changed).toHaveBeenCalledOnce()
  avatars.dispose()
  expect(avatars.bodies().size).toBe(0)
})

it('fetches only sealed refs, caches transfer bytes and enforces actual model size and hash blocks', async () => {
  const plain = modernVrm({ ...modernMeta, avatarPermission: 'everyone', allowRedistribution: true })
  const sealed = await sealAvatar(plain)
  const fetch = vi.fn(async (cid: string) => cid === 'sealed' ? sealed.bytes : plain)
  const blocks = new Set<string>(), ref = formatAvatarRef('sealed', sealed.key)
  const source = createVrmSource(fetch, () => blocks)
  expect((await source.get(ref)).bytes).toEqual(plain)
  await expect(source.get('sealed')).rejects.toThrow()
  expect(fetch).toHaveBeenCalledExactlyOnceWith('sealed')
  await expect(source.get('bare')).rejects.toThrow()
  await expect(source.get(ref, { sha256: '0'.repeat(64) })).rejects.toThrow()
  blocks.add(await modelDigest(plain))
  await expect(source.get(ref, { attested: true })).rejects.toThrow()
  blocks.add('sealed')
  await expect(source.get(ref)).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(1)
  await expect(source.get('invalid.ref')).rejects.toThrow()
  fetch.mockResolvedValueOnce(new Uint8Array(PLAZA_VRM_MAX_BYTES + 34))
  await expect(source.get(sealedRef('large'))).rejects.toThrow('Avatar size limit')
  source.clear()
})

it.each([modernVrm(), modernVrm(null)])('renders restricted and missing metadata only with attestation', async bytes => {
  const sealed = await sealAvatar(bytes), ref = formatAvatarRef('sealed', sealed.key)
  const source = createVrmSource(async () => sealed.bytes)
  await expect(source.get(ref)).rejects.toThrow('rights unconfirmed')
  expect((await source.get(ref, { attested: true })).bytes).toEqual(bytes)
})

it('rejects non-VRM and plaintext content even with an attested sealed reference', async () => {
  const sealed = await sealAvatar(glb({}))
  for (const content of [sealed.bytes, glb({})]) {
    const source = createVrmSource(async () => content)
    await expect(source.get(formatAvatarRef('test', sealed.key), { attested: true })).rejects.toThrow()
  }
})

it('evicts the instance transfer cache on leave, including transfers completing after clear', async () => {
  const bytes = modernVrm({ ...modernMeta, avatarPermission: 'everyone', allowRedistribution: true })
  const sealed = await sealAvatar(bytes), ref = formatAvatarRef('sealed', sealed.key)
  let finish!: (bytes: Uint8Array) => void
  const fetch = vi.fn<() => Promise<Uint8Array>>()
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    .mockResolvedValue(sealed.bytes)
  const source = createVrmSource(fetch)
  const pending = source.get(ref)
  source.clear()
  finish(sealed.bytes)
  await pending
  await source.get(ref)
  await source.get(ref)
  expect(fetch).toHaveBeenCalledTimes(2)
  source.clear()
  await source.get(ref)
  expect(fetch).toHaveBeenCalledTimes(3)
  source.clear()
})

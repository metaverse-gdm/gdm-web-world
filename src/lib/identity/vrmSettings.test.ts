import { expect, it, vi } from 'vitest'
import { parseAvatarRef, unsealAvatar } from '@tik-choco/mistseed/avatar/core'
import { glb, modernMeta, modernVrm } from '../../test/vrm'
import { modelDigest, prepareVrmFile, readLocalVrm, settingKey } from './vrmSettings'
import { VRM_MAX_BYTES } from './vrmLicense'

it.each([
  [modernVrm({ ...modernMeta, avatarPermission: 'everyone', allowRedistribution: true }), 'redistributable'],
  [modernVrm(), 'attestation-required'], [modernVrm(null), 'invalid'],
] as const)('stores only the sealed bytes after the required confirmations', async (bytes, verdict) => {
  const store = vi.fn<(name: string, bytes: Uint8Array) => Promise<string>>().mockResolvedValue('test-cid')
  const draft = await prepareVrmFile(new File([bytes], 'model.vrm'))
  expect(draft.license.verdict).toBe(verdict)
  for (const rights of [false, true]) for (const attested of [false, true]) {
    if (rights && (attested || verdict === 'redistributable')) continue
    await expect(draft.confirm({ rights, attested, standin: false }, vi.fn(), store)).rejects.toThrow('Missing VRM consent')
  }
  expect(store).not.toHaveBeenCalled()
  const consent = { rights: true, attested: verdict !== 'redistributable', standin: false }
  const receipt = await draft.confirm(consent, vi.fn(), store)
  expect(receipt).toMatchObject({ verdict, sha256: await modelDigest(bytes), termsVersion: 1, standin: false })
  expect(await unsealAvatar(store.mock.calls[0][1], parseAvatarRef(receipt.vrmRef)!.key)).toEqual(bytes)
  localStorage.setItem(settingKey('owner'), JSON.stringify(receipt))
  expect(readLocalVrm('owner')).toEqual(receipt)
  localStorage.setItem(settingKey('owner'), JSON.stringify({ ...receipt, vrmRef: 'bare' }))
  expect(readLocalVrm('owner')).toBeUndefined()
})
it('rejects oversize, wrong extension, broken container and ordinary GLB before storage', async () => {
  const oversized = new File([], 'big.vrm')
  Object.defineProperty(oversized, 'size', { value: VRM_MAX_BYTES + 1 })
  const read = vi.spyOn(oversized, 'arrayBuffer')
  for (const file of [oversized, new File([modernVrm()], 'a.glb'), new File(['VRM'], 'a.vrm'), new File([glb({})], 'a.vrm')]) {
    await expect(prepareVrmFile(file)).rejects.toThrow()
  }
  expect(read).not.toHaveBeenCalled()
})

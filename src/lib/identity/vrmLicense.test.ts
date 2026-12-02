import { expect, it } from 'vitest'
import { glb, modernMeta, modernVrm, legacyVrm } from '../../test/vrm'
import { parseVrmLicense } from './vrmLicense'

it('reads the complete VRM 1.0 terms directly from a GLB subarray and applies spec defaults', () => {
  expect(parseVrmLicense(modernVrm())).toMatchObject({ version: '1.0', title: 'Garden model', authors: ['Sora'], credit: 'Sora',
    verdict: 'attestation-required', conditions: { avatarPermission: 'onlyAuthor', allowRedistribution: false, modification: 'prohibited',
      commercialUsage: 'personalNonProfit', creditNotation: 'required', allowExcessivelyViolentUsage: false,
      allowExcessivelySexualUsage: false, allowPoliticalOrReligiousUsage: false, allowAntisocialOrHateUsage: false } })
  const meta = { ...modernMeta, avatarPermission: 'everyone', allowRedistribution: true, version: '3', copyrightInformation: '© Sora',
    references: ['Garden'], thirdPartyLicenses: 'Outfit by Aoi', contactInformation: '@sora', otherLicenseUrl: 'https://example.org/terms',
    allowExcessivelyViolentUsage: true, thumbnailImage: 0, commercialUsage: 'corporation', modification: 'allowModificationRedistribution' }
  const bytes = modernVrm(meta), padded = new Uint8Array(bytes.length + 9)
  padded.set(bytes, 9)
  expect(parseVrmLicense(padded.subarray(9))).toMatchObject({ verdict: 'redistributable', modelVersion: '3', copyrightInformation: '© Sora',
    thumbnailImage: 0, credit: '© Sora\nOutfit by Aoi\nGarden', urls: { licenseUrl: modernMeta.licenseUrl, otherLicenseUrl: meta.otherLicenseUrl },
    contactInformation: '@sora', conditions: { avatarPermission: 'everyone', allowExcessivelyViolentUsage: true, commercialUsage: 'corporation' } })
})
it.each([{ avatarPermission: 'onlySeparatelyLicensedPerson' }, { avatarPermission: 'onlyAuthor' }, { allowRedistribution: false }])(
  'requires separate permission for valid restricted terms %o', fields => {
    expect(parseVrmLicense(modernVrm({ ...modernMeta, avatarPermission: 'everyone', allowRedistribution: true, ...fields })).verdict).toBe('attestation-required')
  })
it.each([{ commercialUsage: 'unknown' }, { allowRedistribution: 'true' }, { modification: null }, { creditNotation: 'never' },
  { authors: [] }, { authors: [''] }, { licenseUrl: undefined }, { licenseUrl: 'https://example.org/future' },
  { allowAntisocialOrHateUsage: 1 }, { otherLicenseUrl: 'javascript:alert(1)' }, { version: 3 }])(
  'requires attestation for invalid or unknown fields %o', fields => {
    const license = parseVrmLicense(modernVrm({ ...modernMeta, avatarPermission: 'everyone', allowRedistribution: true, ...fields }))
    expect(license.verdict).toBe('invalid')
    expect(license.urls.otherLicenseUrl).toBeUndefined()
  })
it.each(['CC0', 'CC_BY', 'CC_BY_SA', 'CC_BY_NC', 'CC_BY_NC_SA', 'CC_BY_ND', 'CC_BY_NC_ND'])(
  'preserves attribution and conditions for %s', licenseName => {
    const meta = { title: 'Hana', author: 'Aoi', version: '2', allowedUserName: 'Everyone', licenseName,
      violentUssageName: 'Disallow', sexualUssageName: 'Allow', commercialUssageName: 'Allow',
      otherLicenseUrl: 'https://example.org/license', otherPermissionUrl: 'https://example.org/use' }
    expect(parseVrmLicense(legacyVrm(meta))).toMatchObject({
      title: 'Hana', authors: ['Aoi'], credit: 'Aoi', version: '0.x', modelVersion: '2', verdict: 'redistributable',
      urls: { otherLicenseUrl: meta.otherLicenseUrl, otherPermissionUrl: meta.otherPermissionUrl },
      conditions: { licenseName, allowRedistribution: true, allowExcessivelyViolentUsage: false, allowExcessivelySexualUsage: true,
        creditNotation: licenseName === 'CC0' ? 'unnecessary' : 'required', commercialUsage: licenseName.includes('_NC') ? 'Disallow' : 'Allow',
        modification: licenseName.endsWith('_ND') ? 'noDerivatives' : licenseName.endsWith('_SA') ? 'shareAlike' : 'allowModificationRedistribution' },
    })
  })
it.each([['Other', 'Everyone', 'attestation-required'], ['Redistribution_Prohibited', 'Everyone', 'attestation-required'],
  ['CC0', 'OnlyAuthor', 'attestation-required'], ['CC0', 'ExplicitlyLicensedPerson', 'attestation-required'],
  ['future', 'Everyone', 'invalid'], ['CC_BY', 'Future', 'invalid']])('checks both 0.x permission fields %s %s', (licenseName, allowedUserName, verdict) => {
    expect(parseVrmLicense(legacyVrm({ licenseName, allowedUserName })).verdict).toBe(verdict)
  })
it('distinguishes an unreadable container from a VRM with unreadable metadata', () => {
  for (const bytes of [new Uint8Array(), glb({}), glb({ VRM: {}, VRMC_vrm: {} }), modernVrm().slice(1), modernVrm().slice(0, -1)]) {
    expect(parseVrmLicense(bytes)).toMatchObject({ version: undefined, verdict: 'invalid' })
  }
  for (const [offset, value] of [[0, 99], [4, 3], [8, 9999], [12, 0xfffffff0], [16, 0], [20, 0xffffffff]]) {
    const bytes = modernVrm()
    new DataView(bytes.buffer).setUint32(offset, value, true)
    expect(parseVrmLicense(bytes).version).toBeUndefined()
  }
  for (const meta of [null, [], {}, 'unknown']) expect(parseVrmLicense(modernVrm(meta))).toMatchObject({ version: '1.0', verdict: 'invalid' })
  expect(parseVrmLicense(glb({ VRM: { specVersion: ['0.0'], meta: { allowedUserName: 'Everyone', licenseName: 'CC0' } } })))
    .toMatchObject({ version: '0.x', verdict: 'invalid' })
})

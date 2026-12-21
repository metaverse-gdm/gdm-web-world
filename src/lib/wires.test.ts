import { beforeAll, describe, expect, it } from 'vitest'
import { signWireWithDelegation } from '@tik-choco/mistai/identity'
import { GLOBAL_ROOM_ID } from '../config'
import { createDidIdentity, signStringWithDidIdentity } from '../crypto/didIdentity'
import type { DidIdentity } from '../crypto/didIdentity'
import { identities, PROJECT_ID, projectFields, upsert } from '../test/fixtures'
import { isAdultWork } from './adultContent'
import { CLOCK_SKEW_MS, DAY_MS } from './delegation'
import { localizedProject } from './localizedProject'
import { explicitProjectKind, projectKind } from './projectKind'
import { isCatalog, isHttpUrl, isRecord, LIMITS, makeWire, readRecord, readWire, recruitmentRoles, validProjectFields, validRecruitment } from './wires'
import { stableStringify, verifyWire } from './wireSign'

let alice: DidIdentity, bob: DidIdentity
let signed: Awaited<ReturnType<typeof upsert>>
const english = { title: 'Train app', summary: 'Check the timetable', description: '' }
const chinese = { title: '列车应用', summary: '查看时刻表', description: '列车' }
beforeAll(async () => {
  [alice, bob] = await identities()
  signed = await upsert(alice)
})

describe('project kinds', () => {
  it('keeps the legacy canonical form and signatures when kind is absent', async () => {
    expect(signed).not.toHaveProperty('kind')
    expect(stableStringify({ ...signed, kind: undefined })).toBe(stableStringify(signed))
    expect(verifyWire(signed)).toBe(true)
    expect(readRecord(JSON.parse(JSON.stringify(signed)))).toEqual(signed)
  })

  it.each(['game', 'tool', 'art'] as const)('signs and verifies the explicit kind %s', async kind => {
    const record = await upsert(alice, { kind })
    expect(readRecord(JSON.parse(JSON.stringify(record)))).toEqual(record)
    expect(verifyWire(record)).toBe(true)
    expect(verifyWire({ ...record, kind: undefined })).toBe(false)
    expect(projectKind(record)).toBe(kind)
  })

  it.each(['future-category', null, 100])('accepts but ignores an unknown signed category (%o)', async kind => {
    const raw = await signWireWithDelegation({ ...signed, kind }, alice)
    const record = readRecord(JSON.parse(JSON.stringify(raw)))
    expect(record?.type).toBe('gdmw:project-upsert')
    if (record?.type !== 'gdmw:project-upsert') throw new Error('Expected project')
    expect(explicitProjectKind(record)).toBeUndefined()
    expect(projectKind(record)).toBe('tool')
    expect(verifyWire(record)).toBe(true)
    expect(JSON.parse(JSON.stringify(record))).toEqual(raw)
    expect(readRecord({ ...raw, kind: 'art' })).toBeUndefined()
  })
})

describe('VRChat world flag', () => {
  it('accepts only an absent flag or true', () => {
    expect(validProjectFields(projectFields)).toBe(true)
    expect(validProjectFields({ ...projectFields, vrchatWorld: undefined })).toBe(true)
    expect(validProjectFields({ ...projectFields, vrchatWorld: true })).toBe(true)
    for (const value of [false, 'true', 1, null, {}]) expect(validProjectFields({ ...projectFields, vrchatWorld: value })).toBe(false)
  })

  it('keeps the legacy canonical form when unset and signs the flag when set', async () => {
    expect(signed).not.toHaveProperty('vrchatWorld')
    expect(readRecord(JSON.parse(JSON.stringify(signed)))).toEqual(signed)
    const record = await upsert(alice, { vrchatWorld: true })
    expect(readRecord(JSON.parse(JSON.stringify(record)))).toEqual(record)
    expect(verifyWire(record)).toBe(true)
    expect(verifyWire({ ...record, vrchatWorld: undefined })).toBe(false)
    const raw = await signWireWithDelegation({ ...signed, vrchatWorld: false }, alice)
    expect(readRecord(JSON.parse(JSON.stringify(raw)))).toBeUndefined()
  })
})

describe('author question for reviewers', () => {
  it('round-trips signed projects with an optional question at the length limit', async () => {
    expect(signed).not.toHaveProperty('reviewQuestion')
    expect(readRecord(JSON.parse(JSON.stringify(signed)))).toEqual(signed)
    const reviewQuestion = 'あ'.repeat(LIMITS.reviewQuestion - 1) + '？'
    const record = await upsert(alice, { reviewQuestion })
    expect(record.reviewQuestion).toBe(reviewQuestion)
    expect(readRecord(JSON.parse(JSON.stringify(record)))).toEqual(record)
  })

  it.each(['', '   ', ' What worked?', 'What worked? ', 'What worked?\nWhy?', 'x'.repeat(LIMITS.reviewQuestion + 1), null])(
    'rejects invalid reviewQuestion %o even on a signed record', async reviewQuestion => {
      expect(validProjectFields({ ...projectFields, reviewQuestion })).toBe(false)
      const raw = await signWireWithDelegation({ ...signed, reviewQuestion }, alice)
      expect(readRecord(JSON.parse(JSON.stringify(raw)))).toBeUndefined()
    },
  )
})

describe('content rating', () => {
  it('accepts only an absent rating or adult when authoring', () => {
    expect(validProjectFields(projectFields)).toBe(true)
    expect(validProjectFields({ ...projectFields, contentRating: undefined })).toBe(true)
    expect(validProjectFields({ ...projectFields, contentRating: 'adult' })).toBe(true)
    for (const value of ['all', 'explicit', true, false, null, 18, {}]) expect(validProjectFields({ ...projectFields, contentRating: value })).toBe(false)
  })

  it('keeps the legacy canonical form for all-ages works and signs the rating when set', async () => {
    expect(signed).not.toHaveProperty('contentRating')
    expect(isAdultWork(signed)).toBe(false)
    expect(readRecord(JSON.parse(JSON.stringify(signed)))).toEqual(signed)
    expect(verifyWire(signed)).toBe(true)
    const record = await upsert(alice, { contentRating: 'adult' })
    expect(readRecord(JSON.parse(JSON.stringify(record)))).toEqual(record)
    expect(verifyWire(record)).toBe(true)
    expect(isAdultWork(record)).toBe(true)
    // The rating cannot be removed or added without breaking the signature.
    expect(verifyWire({ ...record, contentRating: undefined })).toBe(false)
    expect(verifyWire({ ...signed, contentRating: 'adult' })).toBe(false)
  })

  it.each(['explicit', 'R18'])('relays an unknown signed rating (%s) intact and reads it as all ages', async rating => {
    const raw = await signWireWithDelegation({ ...signed, contentRating: rating }, alice)
    const record = readRecord(JSON.parse(JSON.stringify(raw)))
    expect(record?.type).toBe('gdmw:project-upsert')
    if (record?.type !== 'gdmw:project-upsert') throw new Error('Expected project')
    expect(isAdultWork(record)).toBe(false)
    expect(verifyWire(record)).toBe(true)
    expect(JSON.parse(JSON.stringify(record))).toEqual(raw)
  })

  it.each([null, 7, true, 'x'.repeat(33)])('rejects a malformed signed rating (%o)', async rating => {
    const raw = await signWireWithDelegation({ ...signed, contentRating: rating }, alice)
    expect(readRecord(JSON.parse(JSON.stringify(raw)))).toBeUndefined()
  })
})

describe('project recruitment', () => {
  const recruitment = { roles: ['programmer' as const, 'sound' as const], description: '**Join us**', contact: 'https://example.com/apply' }

  it('round-trips a signed project and accepts legacy records without recruitment', async () => {
    const record = await upsert(alice, { recruitment })
    expect(readRecord(JSON.parse(JSON.stringify(record)))).toEqual(record)
    expect(readRecord(JSON.parse(JSON.stringify(signed)))).toEqual(signed)
    expect(signed).not.toHaveProperty('recruitment')
    const noContact = await upsert(alice, { recruitment: { roles: [], description: '' } })
    expect(readRecord(JSON.parse(JSON.stringify(noContact)))).toEqual(noContact)
    const allLegacy = await upsert(alice, { recruitment: { ...recruitment, roles: [...recruitmentRoles] } })
    expect(readRecord(JSON.parse(JSON.stringify(allLegacy)))).toEqual(allLegacy)
    const custom = await upsert(alice, { recruitment: { ...recruitment, roles: ['programmer', 'Animator', '未知ロール', 'a'.repeat(LIMITS.recruitmentRole), '5', '6', '7', '8'] } })
    expect(readRecord(JSON.parse(JSON.stringify(custom)))).toEqual(custom)
    expect(validRecruitment({ ...custom.recruitment, enabled: true }, true)).toBe(true)
  })

  it.each([
    null, false, { ...recruitment, enabled: false },
    { ...recruitment, roles: ['programmer', 'programmer'] }, { ...recruitment, roles: 'programmer' },
    { ...recruitment, roles: ['Animator', 'animator'] }, { ...recruitment, roles: ['programmer', 'PROGRAMMER'] },
    { ...recruitment, roles: [''] }, { ...recruitment, roles: [' '] }, { ...recruitment, roles: [' Artist'] },
    { ...recruitment, roles: ['Artist '] }, { ...recruitment, roles: [42] }, { ...recruitment, roles: [null] },
    { ...recruitment, roles: ['a'.repeat(LIMITS.recruitmentRole + 1)] },
    { ...recruitment, roles: Array.from({ length: LIMITS.recruitmentRoles + 1 }, (_, i) => `Role ${i}`) },
    { ...recruitment, description: undefined }, { ...recruitment, description: 'a'.repeat(LIMITS.recruitmentDescription + 1) },
    { ...recruitment, contact: 1 }, { ...recruitment, contact: '' }, { ...recruitment, contact: 'a'.repeat(LIMITS.recruitmentContact + 1) },
    { ...recruitment, unexpected: true },
  ])('rejects invalid recruitment even in a signed record (%o)', async value => {
    expect(readRecord(await signWireWithDelegation({ ...signed, recruitment: value }, alice))).toBeUndefined()
  })

  it.each([['Animator', 'ANIMATOR'], [''], [' '], [' Artist'], ['Artist '], [null],
    ['a'.repeat(LIMITS.recruitmentRole + 1)], Array.from({ length: LIMITS.recruitmentRoles + 1 }, (_, i) => `Role ${i}`),
  ].map(roles => ({ roles })))('rejects invalid roles in a draft ($roles)', ({ roles }) => {
    expect(validRecruitment({ ...recruitment, enabled: false, roles }, true)).toBe(false)
  })
})

describe('group wires', () => {
  const groupId = '190b17ef-7ad2-43e4-b374-351e89cc5c45'
  const now = 25
  const groupFields = {
    type: 'gdmw:group-upsert', groupId, name: 'Train club', createdAt: 20, updatedAt: now, rev: 1,
  } as const

  async function sign(overrides: Record<string, unknown> = {}) {
    const fields = {
      v: 1, roomId: GLOBAL_ROOM_ID, fromId: alice.did, ...groupFields, members: [bob.did], ...overrides,
    }
    return signWireWithDelegation(fields, alice)
  }

  it('round-trips group upserts, deletes and both membership states as catalog records', async () => {
    const records = await Promise.all([
      makeWire(alice, { ...groupFields, members: [] }),
      makeWire(alice, { ...groupFields, bio: 'About the club', avatarCid: 'A'.repeat(32), members: [bob.did] }),
      makeWire(alice, { type: 'gdmw:group-delete', groupId, deletedAt: now }),
      makeWire(bob, { type: 'gdmw:group-membership', groupId, joined: true, updatedAt: now }),
      makeWire(bob, { type: 'gdmw:group-membership', groupId, joined: false, updatedAt: now }),
    ])
    for (const record of records) {
      const parsed = readRecord(JSON.parse(JSON.stringify(record)), now)
      expect(parsed).toEqual(record)
      expect(parsed && isCatalog(parsed)).toBe(true)
    }
  })

  it.each([
    { name: '' }, { name: ' ' }, { name: ' Club' }, { name: 'Club ' },
    { name: 'a'.repeat(LIMITS.groupName + 1) },
    { bio: '' }, { bio: ' About' }, { bio: 'About ' }, { bio: 'a'.repeat(LIMITS.bio + 1) }, { bio: 1 },
    { avatarCid: '' }, { avatarCid: 'https://example.com/image.png' }, { avatarCid: null },
    { members: ['not-a-did'] }, { members: 'not-an-array' },
    { groupId: 'abc' }, { groupId: '190b17ef-7ad2-13e4-b374-351e89cc5c45' },
    { createdAt: 0 }, { updatedAt: 19 }, { rev: 0 }, { rev: 1.5 },
  ])('rejects a correctly signed invalid group upsert (%o)', async overrides => {
    expect(readRecord(await sign(overrides), now)).toBeUndefined()
  })

  it('rejects duplicate member DIDs even when they are valid DIDs', async () => {
    expect(readRecord(await sign({ members: [bob.did, bob.did] }), now)).toBeUndefined()
  })

  it('accepts fields at their limits and rejects one too many distinct members', async () => {
    const extra = await Promise.all(Array.from({ length: LIMITS.groupMembers - 1 }, () => createDidIdentity()))
    const members = [alice.did, bob.did, ...extra.map(identity => identity.did)]
    const atLimit = {
      name: 'a'.repeat(LIMITS.groupName), bio: 'b'.repeat(LIMITS.bio), members: members.slice(0, LIMITS.groupMembers),
    }
    const valid = await sign(atLimit)
    expect(readRecord(valid, now)).toEqual(valid)
    expect(readRecord(await sign({ ...atLimit, members }), now)).toBeUndefined()
  })

  it.each([
    { type: 'gdmw:group-delete', groupId: 'invalid', deletedAt: now },
    { type: 'gdmw:group-delete', groupId, deletedAt: 0 },
    { type: 'gdmw:group-membership', groupId: 'invalid', joined: true, updatedAt: now },
    { type: 'gdmw:group-membership', groupId, joined: 'true', updatedAt: now },
    { type: 'gdmw:group-membership', groupId, joined: 1, updatedAt: now },
    { type: 'gdmw:group-membership', groupId, joined: true, updatedAt: 0 },
  ])('rejects a correctly signed invalid group delete or membership (%o)', async payload => {
    const fields = { v: 1, roomId: GLOBAL_ROOM_ID, fromId: alice.did, ...payload }
    expect(readRecord(await signWireWithDelegation(fields, alice), now)).toBeUndefined()
  })

  it('enforces the future clock-skew limit for each group record type', async () => {
    const at = now + CLOCK_SKEW_MS
    const records = await Promise.all([
      makeWire(alice, { ...groupFields, members: [], updatedAt: at }),
      makeWire(alice, { type: 'gdmw:group-delete', groupId, deletedAt: at }),
      makeWire(bob, { type: 'gdmw:group-membership', groupId, joined: true, updatedAt: at }),
    ])
    for (const record of records) {
      expect(readRecord(record, now)).toEqual(record)
      expect(readRecord(record, now - 1)).toBeUndefined()
    }
  })

  it('round-trips a project with a valid optional groupId', async () => {
    const project = await upsert(alice, { groupId })
    expect(project.groupId).toBe(groupId)
    expect(readRecord(JSON.parse(JSON.stringify(project)), now)).toEqual(project)
  })

  it.each(['abc', '', '190b17ef-7ad2-13e4-b374-351e89cc5c45'])('rejects a signed project with an invalid groupId (%s)', async invalidId => {
    const fields = { ...signed, groupId: invalidId }
    expect(readRecord(await signWireWithDelegation(fields, alice), now)).toBeUndefined()
  })
})

describe('stats wires', () => {
  const day = '2026-06-18'
  const start = Date.parse(day)
  const now = start + 1000
  const views = { [PROJECT_ID]: 7 }
  const projects = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) =>
    [`190b17ef-7ad2-43e4-b374-${String(i).padStart(12, '0')}`, 7]))

  async function sign(overrides: Record<string, unknown> = {}) {
    const fields = { v: 1, roomId: GLOBAL_ROOM_ID, fromId: alice.did, type: 'gdmw:stats', day, views, updatedAt: now, ...overrides }
    return { ...fields, signature: await signStringWithDidIdentity(alice, stableStringify(fields)) }
  }

  it('validates signed stats as non-catalog records and enforces UTC boundaries', async () => {
    const wire = await sign({ views: projects(LIMITS.statsProjects) })
    const verified = readWire(wire, now)
    expect(verified && isRecord(verified)).toBe(true)
    expect(verified && isCatalog(verified)).toBe(false)
    expect(readRecord(wire, now)).toEqual(wire)
    expect(readRecord({ ...wire, views }, now)).toBeUndefined()
    expect(readRecord(await sign({ updatedAt: start - CLOCK_SKEW_MS }), now)).toBeDefined()
    expect(readRecord(await sign({ updatedAt: start + DAY_MS + CLOCK_SKEW_MS - 1 }), start + DAY_MS)).toBeDefined()
    expect(readRecord(wire, start + 89 * DAY_MS)).toBeDefined()
    expect(readRecord(wire, start + 90 * DAY_MS)).toBeUndefined()
  })

  it.each([
    { day: '2026-02-30' }, { day: '2026-6-18' }, { day: '2026-06-18T00:00:00Z' },
    { day: '2026-06-19', updatedAt: start + DAY_MS - CLOCK_SKEW_MS },
    { updatedAt: now + CLOCK_SKEW_MS + 1 }, { updatedAt: start - CLOCK_SKEW_MS - 1 },
    { updatedAt: start + DAY_MS + CLOCK_SKEW_MS }, { updatedAt: now + 0.5 },
    { views: {} }, { views: [1] }, { views: { invalid: 1 } }, { views: { [PROJECT_ID]: '1' } },
    { views: { [PROJECT_ID]: 0 } }, { views: { [PROJECT_ID]: 8 } }, { views: { [PROJECT_ID]: 2.5 } },
    { views: projects(LIMITS.statsProjects + 1) }, { delegation: 'x'.repeat(LIMITS.statsBytes) }, { extra: true },
  ])('rejects a correctly signed invalid record (%o)', async overrides => {
    expect(readRecord(await sign(overrides), now)).toBeUndefined()
  })

  it('bounds a declared day that is in the future even if the signed timestamp is within skew', async () => {
    const wire = await sign({ day: '2026-06-19', updatedAt: start + DAY_MS - CLOCK_SKEW_MS })
    expect(readRecord(wire, start + DAY_MS - CLOCK_SKEW_MS - 1)).toBeUndefined()
    expect(readRecord(wire, start + DAY_MS - CLOCK_SKEW_MS)).toBeDefined()
  })
})

describe('wire validation and signatures', () => {
  it('round-trips a signed project with no URL and does not allow changing its URL without re-signing', async () => {
    const project = await upsert(alice, { url: undefined })
    const serialized = JSON.parse(JSON.stringify(project))
    expect(serialized).not.toHaveProperty('url')
    expect(readRecord(serialized)).toEqual(serialized)
    expect(verifyWire(serialized)).toBe(true)
    expect(readRecord({ ...serialized, url: 'https://example.com/' })).toBeUndefined()
  })
  it('round-trips a Web Crypto Ed25519 signature through the wire and vault verifier', () => {
    expect(signed.fromId).toBe(alice.did)
    expect(signed.roomId).toBe(GLOBAL_ROOM_ID)
    expect(signed).not.toHaveProperty('lang')
    expect(signed).not.toHaveProperty('translations')
    expect(signed).not.toHaveProperty('thumbnailUrl')
    expect(readRecord(JSON.parse(JSON.stringify(signed)))).toEqual(signed)
    expect(verifyWire(signed)).toBe(true)
  })
  it('signs each translation and a direct thumbnail URL', async () => {
    const project = await upsert(alice, {
      lang: 'ja', translations: { en: english, zh: chinese }, thumbnailUrl: 'https://example.com/train.png',
    })
    expect(readRecord(JSON.parse(JSON.stringify(project)))).toEqual(project)
    expect(localizedProject(project, 'zh')).toEqual({ ...chinese, lang: 'zh' })
    const primary = { title: signed.title, summary: signed.summary, description: signed.description }
    expect(localizedProject(project, 'ja')).toEqual({ ...primary, lang: 'ja' })
    expect(localizedProject(signed, 'en')).toEqual(primary)
    expect(readWire({ ...project, translations: { en: { ...english, title: 'Changed' } } })).toBeUndefined()
  })
  it('signs a media gallery of uploads, images and videos', async () => {
    const project = await upsert(alice, {
      media: [{ cid: 'A'.repeat(32) }, { url: 'https://example.com/shot.png' }, { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }],
    })
    expect(readRecord(JSON.parse(JSON.stringify(project)))).toEqual(project)
  })
  it('verifies a signed profile as a catalog record', async () => {
    const profile = await makeWire(alice, { type: 'gdmw:profile', displayName: '開発チーム', updatedAt: 25 })
    const parsed = readRecord(JSON.parse(JSON.stringify(profile)))
    expect(parsed).toEqual(profile)
    expect(parsed && isCatalog(parsed)).toBe(true)
    expect(readRecord({ ...profile, displayName: 'Changed' })).toBeUndefined()
  })
  it('verifies a signed profile with a self-introduction and avatar', async () => {
    const profile = await makeWire(alice, { type: 'gdmw:profile', displayName: 'Circle', bio: '**ゲーム**サークル', avatarCid: 'A'.repeat(32), updatedAt: 25 })
    expect(readRecord(JSON.parse(JSON.stringify(profile)))).toEqual(profile)
    expect(readRecord({ ...profile, bio: 'Changed' })).toBeUndefined()
    expect(readRecord({ ...profile, avatarCid: 'B'.repeat(32) })).toBeUndefined()
  })
  it('verifies ordered profile links and preserves legacy serialization when omitted', async () => {
    const payload = { type: 'gdmw:profile' as const, displayName: 'Circle', updatedAt: 25 }
    const links = [{ url: 'https://github.com/circle', label: 'Code' }, { url: 'http://example.com' }]
    const profile = await makeWire(alice, { ...payload, links })
    expect(readRecord(JSON.parse(JSON.stringify(profile)))).toEqual(profile)
    expect(readRecord({ ...profile, links: [...links].reverse() })).toBeUndefined()
    expect(JSON.stringify(await makeWire(alice, { ...payload, links: undefined }))).toEqual(JSON.stringify(await makeWire(alice, payload)))
  })
  it.each([
    { displayName: '' }, { displayName: ' ' }, { displayName: ' Name' }, { displayName: 'Name ' },
    { displayName: 'a'.repeat(LIMITS.displayName + 1) }, { updatedAt: 0 }, { updatedAt: 1.5 },
    { updatedAt: 25 + CLOCK_SKEW_MS + 1 }, { subject: 'elsewhere' },
    { bio: '' }, { bio: ' About' }, { bio: 'a'.repeat(LIMITS.bio + 1) }, { bio: 1 },
    { avatarCid: '' }, { avatarCid: 'https://example.com/image.png' }, { avatarCid: 1 },
    { links: [] }, { links: null }, { links: 'https://example.com' },
    { links: Array.from({ length: 9 }, () => ({ url: 'https://example.com' })) },
    { links: [{ url: 'javascript:alert(1)' }] }, { links: [{ url: 'ftp://example.com' }] },
    { links: [{ url: 'https://example.com', label: 'x'.repeat(33) }] },
    { links: [{ url: 'https://example.com', label: 1 }] }, { links: [{ url: 'https://example.com', extra: true }] },
  ])('rejects an invalid profile even when correctly signed (%o)', async update => {
    const fields = {
      v: 1, roomId: GLOBAL_ROOM_ID, fromId: alice.did,
      type: 'gdmw:profile', displayName: 'Valid', updatedAt: 25, ...update,
    }
    expect(readRecord(await signWireWithDelegation(fields, alice), 25)).toBeUndefined()
  })
  it('uses canonical object key ordering', () => {
    expect(stableStringify({ z: undefined, zeta: 5, a: [{ body: '日本語', a: 1 }] }))
      .toBe('{"a":[{"a":1,"body":"日本語"}],"zeta":5}')
    expect(verifyWire(Object.fromEntries(Object.entries(signed).reverse()))).toBe(true)
  })
  it('still verifies legacy code-unit-sorted signatures for each wire schema', async () => {
    function legacy(value: unknown): string {
      if (value === null || typeof value !== 'object') return JSON.stringify(value)
      if (Array.isArray(value)) return `[${value.map(legacy).join(',')}]`
      const object = value as Record<string, unknown>
      return `{${Object.keys(object).sort().filter(key => object[key] !== undefined)
        .map(key => `${JSON.stringify(key)}:${legacy(object[key])}`).join(',')}}`
    }
    const { signature, ...project } = signed
    const payloads = [
      project,
      { type: 'gdmw:project-delete', projectId: signed.projectId, deletedAt: 20 },
      { type: 'gdmw:approval', subject: bob.did, issuedAt: 20, expiresAt: 30, role: 'member', note: 'ok', requestSignature: signature },
      { type: 'gdmw:revocation', subject: bob.did, revokedAt: 20 },
      { type: 'gdmw:approval-request', displayName: 'User', message: '', requestedAt: 20 },
      { type: 'gdmw:request-reject', subject: bob.did, requestSignature: signature, rejectedAt: 20 },
      { type: 'gdmw:sync-digest', keys: [signature] },
      { type: 'gdmw:sync-want', keys: [signature] },
      { type: 'gdmw:sync-records', records: [signed] },
      { type: 'gdmw:vault-config', config: { by: alice.did, mode: 'custom', room: 'escrow', rev: 1 } },
    ]
    for (const payload of payloads) {
      const fields = { v: 1, roomId: GLOBAL_ROOM_ID, fromId: alice.did, ...payload }
      expect(stableStringify(fields)).toBe(legacy(fields))
      const legacyWire = { ...fields, signature: await signStringWithDidIdentity(alice, legacy(fields)) }
      expect(readWire(legacyWire)).toEqual(legacyWire)
    }
  })
  it.each([
    { title: '' }, { summary: 'a'.repeat(LIMITS.summary + 1) }, { description: [] },
    { projectId: 'abc' }, { repoUrl: 'data:text/html,x' }, { url: 'javascript:alert(1)' },
    { gameUrl: 'javascript:alert(1)' }, { gameUrl: '' }, { gameUrl: null }, { gameUrl: 7 },
    { gameUrl: 'https://user@example.com' }, { gameUrl: 'https://example.com/' + 'a'.repeat(LIMITS.url) },
    { bgmUrl: 'data:audio/mpeg;base64,a' }, { bgmUrl: '' }, { bgmUrl: null }, { bgmUrl: 'https://user@example.com/song.mp3' },
    { bgmUrl: 'https://example.com/' + 'a'.repeat(LIMITS.url) },
    { highlights: [] }, { highlights: null }, { highlights: 'text' }, { highlights: [7] },
    { highlights: [''] }, { highlights: [' leading'] }, { highlights: ['two\nlines'] },
    { highlights: ['👩🏽‍🚀'.repeat(41)] }, { highlights: Array(9).fill('hello') },
    { tags: ['a', 'a'] }, { tags: [7] }, { updatedAt: 19 }, { rev: 2.5 },
    { thumb: 'unknown-key' }, { thumbnailCid: 'https://evil.invalid/' }, { v: 2 },
    { lang: 'fr' }, { translations: [] }, { translations: { fr: english } },
    { lang: 'en', translations: { en: english } },
    { translations: { ja: english, en: english, zh: chinese } },
    { translations: { en: { ...english, title: ' ' } } },
    { translations: { en: { ...english, summary: '' } } },
    { translations: { en: { title: english.title, summary: english.summary } } },
    { translations: { en: { ...english, description: 'a'.repeat(LIMITS.description + 1) } } },
    { translations: { en: { ...english, url: 'https://example.com' } } },
    { thumbnailUrl: 'http://example.com/image.png' }, { thumbnailUrl: 'https://user@example.com/image.png' },
    { thumbnailUrl: 'https://example.com/' + 'a'.repeat(LIMITS.url) }, { thumbnailUrl: '' },
    { thumbnailUrl: 'https://example.com/image.png', thumbnailCid: 'A'.repeat(32) },
    { media: [] }, { media: {} }, { media: [{ url: 'http://example.com/a.png' }] }, { media: [{ cid: 'bad' }] },
    { media: [{ url: 'https://example.com/a.png', cid: 'A'.repeat(32) }] }, { media: [{ src: 'https://example.com/a.png' }] },
    { media: Array.from({ length: LIMITS.media + 1 }, (_, i) => ({ url: `https://example.com/${i}.png` })) },
  ])('rejects invalid fields even when correctly signed (%o)', async update => {
    const fields = { ...signed, ...update }
    expect(readWire(await signWireWithDelegation(fields, alice))).toBeUndefined()
  })
  it('accepts signed project records with either URL independently or both', async () => {
    for (const urls of [
      { url: undefined, gameUrl: 'http://localhost:1234' },
      { url: signed.url, gameUrl: 'https://example.com/game' },
      { url: signed.url },
    ]) {
      const wire = await signWireWithDelegation({ ...signed, ...urls }, alice)
      expect(readRecord(wire)).toEqual(wire)
    }
    const withoutGame = await signWireWithDelegation({ ...signed, gameUrl: undefined }, alice)
    expect(JSON.stringify(withoutGame)).toBe(JSON.stringify(signed))
    expect(JSON.parse(JSON.stringify(withoutGame))).not.toHaveProperty('gameUrl')
  })
  it('accepts optional BGM and grapheme-bounded highlights and preserves the legacy wire when omitted', async () => {
    const extra = { highlights: ['魔法を作る', '👩🏽‍🚀'.repeat(40)], bgmUrl: 'http://example.com/audio.ogg' }
    expect(readRecord(await signWireWithDelegation({ ...signed, ...extra }, alice))).toMatchObject(extra)
    const omitted = await signWireWithDelegation({ ...signed, highlights: undefined, bgmUrl: undefined }, alice)
    expect(JSON.stringify(omitted)).toBe(JSON.stringify(signed))
  })
  it('rejects a signature made for another room', async () => {
    const fields = { ...signed, roomId: 'elsewhere' }
    const forgedRoom = await signWireWithDelegation(fields, alice)
    expect(verifyWire(forgedRoom)).toBe(true)
    expect(readWire(forgedRoom)).toBeUndefined()
  })
  it('rejects content tampering and DID impersonation', () => {
    expect(readWire({ ...signed, url: 'https://alternate.example' })).toBeUndefined()
    expect(readWire({ ...signed, fromId: bob.did })).toBeUndefined()
    expect(readWire({ ...signed, signature: signed.signature + '==' })).toBeUndefined()
  })
  it('does not let a caller sign for another DID', async () => {
    await expect(signWireWithDelegation({ fromId: bob.did }, alice)).rejects.toThrow()
  })
  it('enforces the URL scheme, hostname and credential rules', () => {
    expect(isHttpUrl(projectFields.url)).toBe(true)
    expect(isHttpUrl('http://localhost:1234')).toBe(true)
    expect(isHttpUrl('//example.com')).toBe(false)
    expect(isHttpUrl('https://user@example.com')).toBe(false)
    expect(isHttpUrl('https://')).toBe(false)
  })
  it('accepts bounded sync control and bars recursive record batches', async () => {
    const batch = await makeWire(alice, { type: 'gdmw:sync-records', records: [signed] })
    expect(readWire(batch)).toEqual(batch)
    expect(readRecord(batch)).toBeUndefined()
    const fields = { ...batch, records: [batch] }
    expect(readWire(await signWireWithDelegation(fields, alice))).toBeUndefined()
  })
})

import { signWireWithDelegation } from '@tik-choco/mistai/identity'
import { describe, expect, it } from 'vitest'
import { approve, identities, upsert } from '../../test/fixtures'
import { deriveCatalog } from '../catalogStore'
import { isCatalog, LIMITS, makeWire, readRecord } from '../wires'
import { availableStandIn, defaultStandIn } from './standin'
import { standInContext, standInSystemPrompt } from './context'
import { noteWorks } from './standinNotes'

describe('signed stand-ins', () => {
  it('round-trips opt-in and disabled records and rejects malformed or oversized fields', async () => {
    const [owner] = await identities()
    const updatedAt = Date.now()
    const fields = { enabled: true, persona: 'Friendly\nCalm', sources: { works: true, profile: false }, pack: ['Hello!'] }
    const record = await makeWire(owner, { type: 'gdmw:standin', updatedAt, ...fields })
    expect(isCatalog(record)).toBe(true)
    expect(readRecord(JSON.parse(JSON.stringify(record)))).toEqual(record)
    expect(readRecord(await makeWire(owner, { type: 'gdmw:standin', updatedAt, ...defaultStandIn() }))).toBeDefined()
    expect(defaultStandIn().enabled).toBe(false)
    const max = await makeWire(owner, { type: 'gdmw:standin', updatedAt, ...fields,
      persona: '🌸'.repeat(LIMITS.standinPersona), pack: Array(LIMITS.standinPackLines).fill('🌸'.repeat(LIMITS.standinPackLine)) })
    expect(new TextEncoder().encode(JSON.stringify(max)).length).toBeLessThan(LIMITS.recordBytes)
    for (const bad of [
      { enabled: 1 }, { enabled: undefined }, { sources: undefined },
      { sources: { works: true } }, { sources: { works: false, profile: false, private: true } },
      { persona: 'a'.repeat(LIMITS.standinPersona + 1) }, { persona: 'x\u0000y' },
      { persona: ' ' }, { persona: 'a' + '\u0300'.repeat(LIMITS.standinPersona * 4) },
      { pack: Array(LIMITS.standinPackLines + 1).fill('a') }, { pack: ['a'.repeat(LIMITS.standinPackLine + 1)] },
      { pack: ['a\nb'] }, { pack: [''] }, { pack: [null] }, { pack: {} },
      { updatedAt: 0 }, { updatedAt: updatedAt + 86400000 }, { subject: owner.did },
    ]) {
      const raw = await signWireWithDelegation({ ...record, ...bad }, owner)
      expect(readRecord(raw)).toBeUndefined()
    }
  })

  it('derives the latest settings for approved members only; disabled records prevent resurrection', async () => {
    const [root, owner, outsider] = await identities()
    const now = Date.now()
    const grant = await approve(root, owner, 'member', now - 100)
    const enabled = await makeWire(owner, { type: 'gdmw:standin', ...defaultStandIn(), enabled: true, updatedAt: now - 2 })
    const disabled = await makeWire(owner, { type: 'gdmw:standin', ...defaultStandIn(), updatedAt: now - 1 })
    const unauthorized = await makeWire(outsider, { type: 'gdmw:standin', ...defaultStandIn(), enabled: true, updatedAt: now })
    const catalog = deriveCatalog([grant, enabled, unauthorized], [root.did], now)
    expect(catalog.standins.get(owner.did)).toEqual(enabled)
    expect(catalog.standins.has(outsider.did)).toBe(false)
    expect(availableStandIn(catalog, owner.did, false)).toEqual(enabled)
    expect(availableStandIn(catalog, owner.did, true)).toBeUndefined()
    expect(availableStandIn(catalog, outsider.did, false)).toBeUndefined()
    const later = deriveCatalog([disabled, unauthorized, grant, enabled], [root.did], now)
    expect(later.standins.get(owner.did)).toEqual(disabled)
    expect(availableStandIn(later, owner.did, false)).toBeUndefined()
    expect(deriveCatalog([enabled], [root.did], now).standins.size).toBe(0)
  })
})

it('projects only the selected public data and the owner persona, never signed metadata or other authors', async () => {
  const [root, owner, other] = await identities()
  const now = Date.now()
  const records = await Promise.all([
    approve(root, owner, 'member', now - 20000),
    approve(root, other, 'member', now - 20000),
    makeWire(owner, { type: 'gdmw:profile', displayName: 'Mika', bio: 'Garden bio ' + owner.did, links: [{ url: 'https://example.org', label: 'Site' }], updatedAt: now }),
    makeWire(owner, { type: 'gdmw:status', text: 'Secret status', setAt: now }),
    upsert(owner, { title: 'Mika work', summary: 'Summary', description: 'Other description', kind: 'art', tags: ['art'], createdAt: now - 1000, updatedAt: now }),
    upsert(other, { projectId: crypto.randomUUID(), title: 'Other work', createdAt: now - 1000, updatedAt: now }),
  ])
  const catalog = deriveCatalog(records, [root.did], now)
  const fields = { ...defaultStandIn(), persona: 'Friendly', enabled: true }
  const context = (works: boolean, profile: boolean) => standInContext(catalog, owner.did, { ...fields, sources: { works, profile } }, 'Mika')
  expect(JSON.parse(context(false, false))).toEqual({ displayName: 'Mika', persona: 'Friendly' })
  expect(JSON.parse(context(true, false))).toEqual({ displayName: 'Mika', persona: 'Friendly', works: [
    { title: 'Mika work', summary: 'Summary', kind: 'art', tags: ['art'] },
  ] })
  expect(JSON.parse(context(false, true))).toEqual({ displayName: 'Mika', persona: 'Friendly', profile: {
    bio: 'Garden bio [redacted]', links: [{ url: 'https://example.org', label: 'Site' }],
  } })
  const prompt = standInSystemPrompt(context(true, true), 'en')
  expect(prompt).toContain('NOT the actual person')
  expect(prompt).toContain('Never make promises')
  for (const forbidden of [owner.did, other.did, 'Other work', 'Other description', 'Secret status', 'signature', 'updatedAt']) {
    expect(prompt).not.toContain(forbidden)
  }
})

it('leaves adult works out of what a stand-in can say and note', async () => {
  const [root, owner] = await identities()
  const now = Date.now()
  const catalog = deriveCatalog(await Promise.all([
    approve(root, owner, 'member', now - 20000),
    upsert(owner, { title: 'Everyday work', summary: 'Fine', createdAt: now - 1000, updatedAt: now }),
    upsert(owner, { projectId: crypto.randomUUID(), title: 'Mature work', summary: 'Adults only', contentRating: 'adult', createdAt: now - 1000, updatedAt: now + 1 }),
  ]), [root.did], now)
  const context = standInContext(catalog, owner.did, { ...defaultStandIn(), enabled: true, sources: { works: true, profile: false } }, 'Mika')
  expect(JSON.parse(context).works.map((work: { title: string }) => work.title)).toEqual(['Everyday work'])
  expect(context).not.toContain('Mature work')
  expect(context).not.toContain('Adults only')
  expect(noteWorks(catalog, owner.did).map(work => work.title)).toEqual(['Everyday work'])
})

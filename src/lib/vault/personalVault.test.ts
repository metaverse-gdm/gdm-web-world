import { createVault } from '@tik-choco/mistvault'
import type { VaultController } from '@tik-choco/mistvault'
import { MemoryProvider } from '@tik-choco/mistvault/testing'
import { formatAvatarRef } from '@tik-choco/mistseed/avatar/core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createBrowserStorage, webp } from '../../test/browserStorage'
import { identities } from '../../test/fixtures'
import { confirmAdultAge } from '../adultContent'
import { readLocalVrm, settingKey } from '../identity/vrmSettings'
import { homeStore } from '../launcher/homeStore'
import { createLocalPreferences, emptyDraft } from '../localPreferences'
import { makeWire } from '../wires'
import type { RequestRecord, StatsRecord } from '../wires'
import { createPersonalAdapter } from './personalVault'
import type { PersonalSnapshot } from './personalVault'

const mist = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof import('../../test/browserStorage').createBrowserStorage> }))
vi.mock('../mistClient', () => ({
  addBlob: (name: string, bytes: Uint8Array) => mist.current.addBlob(name, bytes),
  pinBlob: (name: string, bytes: Uint8Array) => mist.current.pinBlob(name, bytes),
  getBlob: (cid: string) => mist.current.getBlob(cid),
  isPinnedBlob: (cid: string) => mist.current.isPinnedBlob(cid),
  opfsReplica: (key: string) => mist.current.opfsReplica(key),
}))

let vault: VaultController | undefined
beforeEach(() => { localStorage.clear(); mist.current = createBrowserStorage() })
afterEach(() => { vault?.dispose(); vault = undefined })

function setup() {
  const preferences = createLocalPreferences()
  const records = new Map<string, RequestRecord | StatsRecord>()
  const changed = vi.fn()
  const adapter = createPersonalAdapter({ preferences, changed, records: {
    get: () => [...records.values()], merge: next => { for (const record of next) records.set(record.signature, record) }, subscribe: () => () => {},
  } })
  return { preferences, records, changed, adapter }
}
/** Another browser: nothing but the vault code is carried over. */
function newBrowser() {
  vault?.dispose()
  localStorage.clear()
  mist.current = createBrowserStorage()
  return setup()
}
async function connect(provider: MemoryProvider, adapter: ReturnType<typeof setup>['adapter'], code?: string) {
  const controller = vault = createVault<PersonalSnapshot>({ adapter, transport: provider })
  if (code) controller.importCode(code)
  controller.enable()
  await vi.waitFor(() => expect(controller.getView().status).not.toBe('off'))
  await vi.waitFor(() => { provider.advertise(); expect(['upToDate', 'restored', 'saved']).toContain(controller.getView().status) })
  return controller
}

it('restores personal data and its files in a new browser with only the vault code', async () => {
  const [me] = await identities()
  const first = setup()
  homeStore.add({ url: 'https://a.example/', title: 'A' })
  homeStore.add({ url: 'https://b.example/', title: 'B' })
  homeStore.move(homeStore.get().items[1].id, 0)
  homeStore.setSettings({ accentColor: '#123456' })
  first.preferences.setName('Me')
  first.preferences.setMcpEnabled(true)
  first.preferences.rememberEmoji('🎉')
  confirmAdultAge('show')
  localStorage.setItem('tc-did-identity-secret', 'dummy-private-key')
  const image = await mist.current.pinBlob('gdm-world-media', webp(1))
  first.preferences.setDraft('new', { ...emptyDraft(), title: 'Unpublished', media: [{ cid: image }] })
  const sealed = new Uint8Array(200).fill(7)
  const { SEALED_AVATAR_NAME } = await import('@tik-choco/mistseed/avatar/core')
  const modelCid = await mist.current.addBlob(SEALED_AVATAR_NAME, sealed)
  const model = { vrmRef: formatAvatarRef(modelCid, 'A'.repeat(43)), sha256: 'a'.repeat(64), verdict: 'redistributable', attestedAt: 20, termsVersion: 1, standin: true }
  localStorage.setItem(settingKey(me.did), JSON.stringify(model))
  expect(readLocalVrm(me.did)).toEqual(model)
  const request = await makeWire(me, { type: 'gdmw:approval-request', displayName: 'Me', message: 'Hello', requestedAt: 20 })
  first.records.set(request.signature, request)

  const provider = new MemoryProvider()
  const saved = await connect(provider, first.adapter)
  await saved.saveNow()
  const code = saved.revealCode()!
  const checkpoint = JSON.stringify(await first.adapter.snapshot())
  expect(checkpoint).not.toMatch(/dummy-private-key|mcpEnabled|adult-content|tcv1-/)
  for (const blob of provider.blobs.values()) expect(new TextDecoder().decode(blob)).not.toContain('Unpublished')

  const second = newBrowser()
  await connect(provider, second.adapter, code)
  expect(homeStore.get().items.map(item => item.title)).toEqual(['B', 'A'])
  expect(homeStore.get().settings.accentColor).toBe('#123456')
  expect(second.preferences.get()).toMatchObject({ displayName: { value: 'Me' }, drafts: { new: { value: { title: 'Unpublished' } } } })
  expect(second.preferences.get().mcpEnabled).toBeUndefined()
  expect(second.preferences.getRecentEmojis()).toEqual(['🎉'])
  expect(readLocalVrm(me.did)).toEqual(model)
  expect(second.changed).toHaveBeenCalled()
  expect([...second.records.keys()]).toEqual([request.signature])
  await vi.waitFor(async () => {
    expect(await mist.current.getBlob(image)).toEqual(webp(1))
    expect(await mist.current.getBlob(modelCid)).toEqual(sealed)
  })
  // The draft's image still has to be published from here.
  expect(await mist.current.isPinnedBlob(image)).toBe(true)
})

it('keeps the data of both browsers on the first sync, then carries removals over', async () => {
  const provider = new MemoryProvider()
  const first = setup()
  homeStore.add({ url: 'https://a.example/', title: 'A' })
  homeStore.add({ url: 'https://shared.example/', title: 'Shared' })
  const saved = await connect(provider, first.adapter)
  await saved.saveNow()
  const code = saved.revealCode()!
  const firstData = Object.entries({ ...localStorage })

  const second = newBrowser()
  homeStore.add({ url: 'https://b.example/', title: 'B' })
  homeStore.add({ url: 'https://shared.example/', title: 'Shared' })
  const joined = await connect(provider, second.adapter, code)
  expect(homeStore.get().items.map(item => item.title).sort()).toEqual(['A', 'B', 'Shared'])
  homeStore.remove(homeStore.get().items.find(item => item.title === 'A')!.id)
  await joined.saveNow()
  joined.dispose()

  localStorage.clear()
  for (const [key, value] of firstData) localStorage.setItem(key, value)
  expect(homeStore.get().items.map(item => item.title)).toContain('A')
  const again = await connect(provider, setup().adapter)
  await again.restoreNow()
  expect(homeStore.get().items.map(item => item.title).sort()).toEqual(['B', 'Shared'])
})

it('does not record shortcuts as removed when HOME is unreadable or from a newer version', async () => {
  const { adapter } = setup()
  homeStore.add({ url: 'https://a.example/', title: 'A' })
  const before = await adapter.snapshot()
  for (const raw of ['{broken', JSON.stringify({ v: 2, items: [] })]) {
    localStorage.setItem('gdm-world:home:v1', raw)
    expect(await adapter.snapshot()).toEqual(before)
    await adapter.apply(before)
    expect(localStorage.getItem('gdm-world:home:v1')).toBe(raw)
  }
})

it('drops malformed entries and rejects a malformed checkpoint', () => {
  const { adapter } = setup()
  expect(() => adapter.parse({ v: 2 })).toThrow()
  expect(adapter.parse({ v: 1, preferences: { v: 1, drafts: {} }, records: [{ type: 'gdmw:stats' }], entries: {
    'home:item:x': { at: 5, value: { id: 'y', url: 'https://a.example/', title: 'A' } }, 'vrm:did:key:zBad': { at: 5, value: { model: null } },
    'home:onboarding': { at: 5, value: true }, unknown: { at: 5, value: 1 },
  } })).toEqual({ v: 1, preferences: { v: 1, drafts: {} }, records: [], entries: { 'home:onboarding': { at: 5, value: true } } })
})

it('restores folder order and membership, propagates deletion and reads old flat checkpoints', async () => {
  const first = setup()
  const a = homeStore.add({ title: 'A', url: 'https://a.example/' })!
  const old = await first.adapter.snapshot()
  const work = homeStore.createFolder('Work')!
  const play = homeStore.createFolder('Play')!
  homeStore.moveFolder(play.id, 0)
  homeStore.moveToFolder(a.id, work.id)
  const saved = await first.adapter.snapshot()
  const second = newBrowser()
  await second.adapter.apply(second.adapter.parse(saved))
  expect(homeStore.get()).toMatchObject({ folders: [play, work], items: [{ ...a, folderId: work.id }] })
  homeStore.removeFolder(work.id)
  const after = await second.adapter.snapshot()
  const third = newBrowser()
  await third.adapter.apply(third.adapter.parse(after))
  expect(homeStore.get()).toMatchObject({ folders: [play], items: [a] })
  expect(homeStore.get().items[0].folderId).toBeUndefined()
  const legacy = newBrowser()
  await legacy.adapter.apply(legacy.adapter.parse(old))
  expect(homeStore.get()).toMatchObject({ folders: [], items: [a] })
})

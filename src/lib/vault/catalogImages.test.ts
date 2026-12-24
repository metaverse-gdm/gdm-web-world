import { createScopeVault } from '@tik-choco/mistvault'
import type { ScopeVault } from '@tik-choco/mistvault'
import { MemoryProvider, memoryStorage } from '@tik-choco/mistvault/testing'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ROOT_ADMIN_DIDS } from '../../config'
import { createBrowserStorage, webp } from '../../test/browserStorage'
import { identities, upsert } from '../../test/fixtures'
import { confirmAdultAge } from '../adultContent'
import { createRecordStore, deriveCatalog } from '../catalogStore'
import { getImageBlob } from '../imageBlobs'
import { createGroupKey, packFile, sealBody } from '../library/seal'
import { makeWire, MEMBERS_SCOPE } from '../wires'
import type { CatalogRecord } from '../wires'
import { createCatalogAdapter } from './catalogAdapter'
import { createCatalogImages } from './catalogImages'

const mist = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof import('../../test/browserStorage').createBrowserStorage> }))
vi.mock('../../config', async importOriginal => ({ ...await importOriginal<typeof import('../../config')>(), ROOT_ADMIN_DIDS: [] }))
vi.mock('../mistClient', () => ({
  addBlob: (name: string, bytes: Uint8Array) => mist.current.addBlob(name, bytes),
  pinBlob: (name: string, bytes: Uint8Array) => mist.current.pinBlob(name, bytes),
  getBlob: (cid: string) => mist.current.getBlob(cid),
  isPinnedBlob: (cid: string) => mist.current.isPinnedBlob(cid),
  opfsReplica: (key: string) => mist.current.opfsReplica(key),
}))

const open: ScopeVault[] = []
beforeEach(() => { localStorage.clear(); ROOT_ADMIN_DIDS.length = 0 })
afterEach(() => { for (const vault of open.splice(0)) vault.dispose() })

/** One browser after another: only the provider and what it stored stay online. */
function browser(provider: MemoryProvider, elected = true, storage = createBrowserStorage()) {
  mist.current = storage
  const store = createRecordStore<CatalogRecord>()
  const catalog = () => deriveCatalog(store.get(), ROOT_ADMIN_DIDS, Date.now())
  const foundUploads = vi.fn()
  const images = createCatalogImages({ catalog, foundUploads })
  store.subscribe(() => images.update(catalog()))
  const vault = createScopeVault({
    app: 'gdm-world', roomId: 'image-test-scope', nodeId: crypto.randomUUID(), storage: memoryStorage(), transport: provider,
    adapter: createCatalogAdapter(store, Promise.resolve(), undefined, images.parts),
    isWriter: () => (elected || images.hasUploads()) && store.get().length > 0,
    defaultConfig: () => ({ mode: 'auto', room: '' }),
  })
  open.push(vault)
  return { storage, store, catalog, images, vault, foundUploads }
}
const restored = (vault: ScopeVault) => vi.waitFor(() => expect(['upToDate', 'restored', 'saved']).toContain(vault.getView().status))
const ready = async (provider: MemoryProvider, vault: ScopeVault) => {
  await vi.waitFor(() => expect(provider.requests.length).toBeGreaterThan(0))
  provider.advertise()
  await restored(vault)
}

it('shows published images in a new browser after the uploader closed', async () => {
  const [author] = await identities()
  ROOT_ADMIN_DIDS.push(author.did)
  const provider = new MemoryProvider()
  const uploader = browser(provider)
  const bytes = { thumb: webp(1), full: webp(2), avatar: webp(3), legacy: webp(4), group: webp(5) }
  const cids = {
    thumb: await uploader.storage.pinBlob('gdm-world-thumbnail', bytes.thumb), full: await uploader.storage.pinBlob('gdm-world-media', bytes.full),
    legacy: await uploader.storage.pinBlob('gdm-world-media', bytes.legacy), group: await uploader.storage.pinBlob('gdm-world-media', bytes.group),
  }
  const draft = await uploader.storage.pinBlob('gdm-world-media', webp(9))
  uploader.store.merge([
    await upsert(author, { media: [{ cid: cids.full, thumb: cids.thumb }] }),
    await makeWire(author, { type: 'gdmw:profile', displayName: 'Author', avatarCid: cids.legacy, updatedAt: 20 }),
    await makeWire(author, { type: 'gdmw:group-upsert', groupId: crypto.randomUUID(), name: 'Group', avatarCid: cids.group, members: [], createdAt: 20, updatedAt: 20, rev: 1 }),
  ])
  await ready(provider, uploader.vault)
  await uploader.vault.saveNow()
  // An image that was never published stays in its browser.
  expect(uploader.images.parts.list(await snapshot(uploader.store)).map(part => part.id)).not.toContain(draft)
  uploader.vault.dispose()

  const visitor = browser(provider, false)
  const shown = getImageBlob(cids.thumb)
  await ready(provider, visitor.vault)
  expect(visitor.catalog().projects.size).toBe(1)
  expect(await shown).toEqual(bytes.thumb)
  await vi.waitFor(async () => {
    for (const name of ['full', 'legacy', 'group'] as const) expect(await visitor.storage.getBlob(cids[name])).toEqual(bytes[name])
  })
  expect(visitor.images.hasUploads()).toBe(false)
  expect(visitor.storage.blobs.has(draft)).toBe(false)
})
const snapshot = async (store: { get(): CatalogRecord[] }) => ({ v: 1 as const, records: store.get() })

it('adds images posted before this version from their uploader, even when another browser is the writer', async () => {
  const [author] = await identities()
  ROOT_ADMIN_DIDS.push(author.did)
  const provider = new MemoryProvider()
  const storage = createBrowserStorage()
  const cid = await storage.pinBlob('gdm-world-thumbnail', webp(1))
  const work = await upsert(author, { thumbnailCid: cid })
  // The elected browser stored the records but never had the image.
  const other = browser(provider)
  other.store.merge([work])
  await ready(provider, other.vault)
  await other.vault.saveNow()
  expect(provider.heads.size).toBe(1)
  other.vault.dispose()

  const uploader = browser(provider, false, storage)
  uploader.store.merge([work])
  await vi.waitFor(() => expect(uploader.foundUploads).toHaveBeenCalled())
  await ready(provider, uploader.vault)
  await uploader.vault.restoreNow()
  await vi.waitFor(() => expect(provider.heads.size).toBe(2))
  uploader.vault.dispose()

  const visitor = browser(provider, false)
  await ready(provider, visitor.vault)
  await vi.waitFor(async () => expect(await visitor.storage.getBlob(cid)).toEqual(webp(1)))
})

it('leaves adult images in the vault until the viewer declares their age', async () => {
  const [author] = await identities()
  ROOT_ADMIN_DIDS.push(author.did)
  const { images, store, storage } = browser(new MemoryProvider())
  const cid = await storage.addBlob('gdm-world-media', webp(1))
  storage.blobs.clear()
  store.merge([await upsert(author, { contentRating: 'adult', media: [{ cid }] })])
  expect(await images.parts.has(cid)).toBe(true)
  confirmAdultAge('blur')
  expect(await images.parts.has(cid)).toBe(false)
})

it('rejects vault bytes that are not the referenced image', async () => {
  const { images, storage } = browser(new MemoryProvider())
  const cid = await storage.addBlob('gdm-world-media', webp(1))
  await expect(images.parts.write(cid, webp(2))).rejects.toThrow('does not match')
  await expect(images.parts.write(await storage.addBlob('gdm-world-media', new Uint8Array(64)), new Uint8Array(64))).rejects.toThrow('does not match')
  expect(await images.parts.has(cid)).toBe(false)
})

it('keeps the encrypted images of limited works for readers, without being able to open them', async () => {
  const [author] = await identities()
  ROOT_ADMIN_DIDS.push(author.did)
  const provider = new MemoryProvider()
  const uploader = browser(provider)
  const { stored } = await packFile(webp(6), true)
  const file = await uploader.storage.pinBlob('gdm-world-skill', stored)
  const projectId = crypto.randomUUID()
  const sealed = await sealBody(await createGroupKey(MEMBERS_SCOPE), { type: 'gdmw:project-sealed', id: projectId, fromId: author.did, createdAt: 20 }, {})
  uploader.store.merge([await makeWire(author, { type: 'gdmw:project-sealed', projectId, createdAt: 20, updatedAt: 20, rev: 1, files: [file], sealed })])
  await ready(provider, uploader.vault)
  await uploader.vault.saveNow()
  uploader.vault.dispose()

  const viewer = browser(provider)
  await ready(provider, viewer.vault)
  await vi.waitFor(() => expect(viewer.storage.blobs.get(file)).toEqual(stored))
  expect(viewer.catalog().projects.size).toBe(0)
})

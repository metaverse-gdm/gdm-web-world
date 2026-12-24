import { vi } from 'vitest'
import type { DidIdentity } from '../crypto/didIdentity'
import { createRecordStore, deriveCatalog } from '../lib/catalogStore'
import { createLibraryAgent } from '../lib/library/agent'
import { createLibraryLocal } from '../lib/library/local'
import { createLibraryRuntime } from '../lib/library/runtime'
import type { Runtime } from '../lib/runtime'
import { makeWire, personId, readRecord } from '../lib/wires'
import type { CatalogRecord, VerifiedRecord } from '../lib/wires'
import { approve, identities, PROJECT_ID, upsert } from './fixtures'

export const GROUP_ID = '7f1b1a3e-6f5b-4c0e-9d43-0f6f0a1f3a10'

/** The part of the runtime the library's screens use, over one shared record store. */
export async function libraryWorld() {
  const [root, alice, bob, , outsider] = await identities()
  const store = createRecordStore<CatalogRecord>()
  const at = Date.now() - 3_600_000
  store.merge([
    await approve(root, alice, 'member', at), await approve(root, bob, 'member', at),
    await upsert(alice, { title: 'Star Farm', url: 'https://example.com/', gameUrl: 'https://example.com/play', createdAt: at, updatedAt: at }),
    await makeWire(alice, { type: 'gdmw:group-upsert', groupId: GROUP_ID, name: 'Moon', members: [alice.did, bob.did], createdAt: at, updatedAt: at, rev: 1 }),
    await makeWire(bob, { type: 'gdmw:group-membership', groupId: GROUP_ID, joined: true, updatedAt: at }),
    await makeWire(bob, { type: 'gdmw:review', projectId: PROJECT_ID, reviewId: 'c0b7a0d2-7d0e-4b55-9d0c-2f6a51a0d001', text: 'Lovely stars', createdAt: at, updatedAt: at }),
  ])
  function open(identity: DidIdentity) {
    const listeners = new Set<() => void>()
    const emit = () => listeners.forEach(listener => listener())
    let catalog = deriveCatalog(store.get(), [root.did], Date.now())
    const library = createLibraryRuntime({
      identity, selfId: () => identity.did, catalog: () => catalog, ready: Promise.resolve(), changed: emit,
      requireMember() { if (!catalog.roles.get(identity.did)) throw new Error('投稿には承認が必要です。'); return identity.did },
      requireSamePerson(wire: VerifiedRecord, id: string) { if (personId(wire) !== id) throw new Error('changed') },
      publish: wire => { store.merge([readRecord(JSON.parse(JSON.stringify(wire))) as CatalogRecord]) },
    })
    store.subscribe(() => { catalog = deriveCatalog(store.get(), [root.did], Date.now()); library.refresh(); emit() })
    library.refresh()
    const libraryLocal = createLibraryLocal(emit)
    let mcpEnabled = false
    let paired = false
    const setPlaying = vi.fn()
    const trackProject = vi.fn()
    const pair = vi.fn(async () => { paired = true; emit() })
    const unpair = vi.fn(async () => { paired = false; emit() })
    const runtime = {
      getCatalog: () => catalog, getSelf: () => ({ id: identity.did }), displayNameFor: () => undefined,
      hasPendingApprovalRequest: () => false, subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
      library, libraryLocal,
      libraryAgent: createLibraryAgent({ library, catalog: () => catalog, selfId: () => identity.did, learned: libraryLocal.learned, changed: emit }),
      presence: { setPlaying }, trackProject,
      preferences: { get: () => ({ mcpEnabled: { value: mcpEnabled } }), setMcpEnabled(value: boolean) { mcpEnabled = value; emit() } },
      mcp: { get: () => ({ state: !mcpEnabled ? 'disabled' : paired ? 'connected' : 'unpaired', ready: mcpEnabled, busy: false, operationError: false, stalled: false, ...(paired && { fingerprint: 'dummy' }) }), pair, unpair },
    }
    return { did: identity.did, runtime: runtime as unknown as Runtime, setPlaying, trackProject, pair, unpair }
  }
  return { store, projectId: PROJECT_ID, alice: open(alice), bob: open(bob), outsider: open(outsider) }
}

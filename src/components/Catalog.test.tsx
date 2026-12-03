import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanguageContext } from '../i18n'
import { deriveCatalog } from '../lib/catalogStore'
import { initLastVisit } from '../lib/lastVisit'
import type { Language } from '../lib/languages'
import type { NetworkView } from '../lib/network'
import type { Runtime } from '../lib/runtime'
import type { ProjectRecord } from '../lib/wires'
import { identities, upsert } from '../test/fixtures'
import { CatalogPage } from './Catalog'

const visitKey = 'gdm-world:last-visit:v1'
let host: HTMLDivElement
let stopVisit: (() => void) | undefined
beforeEach(() => {
  localStorage.removeItem(visitKey)
  host = document.body.appendChild(document.createElement('div'))
})
afterEach(() => {
  act(() => render(null, host))
  host.remove()
  stopVisit?.()
  stopVisit = undefined
  localStorage.removeItem(visitKey)
  vi.useRealTimers()
})

type RestoreStatus = ReturnType<Runtime['scopeVault']['getView']>['status']

function setup(projects: ReadonlyMap<string, ProjectRecord> = new Map(), initialSearch?: string) {
  const state: { network: NetworkView; restore: RestoreStatus; approved: boolean } = {
    network: { status: 'joined', peers: 1 }, restore: 'upToDate', approved: false,
  }
  let restoreListener: (view: { status: RestoreStatus }) => void
  const runtime = {
    getNetwork: () => state.network,
    getSelf: () => ({ id: 'viewer' }),
    getCatalog: () => ({ profiles: new Map(), roles: new Map(state.approved ? [['viewer', 'member']] : []) }),
    displayNameFor: () => 'Author',
    getProjectReactions: () => [],
    preferences: { get: () => ({}), getFavorites: () => new Set() },
    scopeVault: {
      getView: () => ({ status: state.restore }),
      subscribe(listener: typeof restoreListener) { restoreListener = listener; return () => {} },
    },
  } as unknown as Runtime
  const draw = (language: Language = 'en') => {
    stopVisit ??= initLastVisit()
    act(() => render(<LanguageContext.Provider value={language}>
      <CatalogPage runtime={runtime} projects={projects} groupFor={() => undefined} trackProject={() => {}}
        impressionsActive={false} initialSearch={initialSearch} publicCatalog />
    </LanguageContext.Provider>, host))
  }
  return { state, draw, notifyRestore: () => act(() => restoreListener({ status: state.restore })) }
}

it('shows a spinner until peers connect and the restore completes', () => {
  const { state, draw, notifyRestore } = setup()
  state.network = { status: 'joining', peers: 0 }
  draw()
  expect(host.querySelector('.catalog-spinner')).not.toBeNull()
  expect(host.textContent).toContain('Connecting to other users and loading the catalog…')

  state.restore = 'restoring'
  notifyRestore()
  state.network = { status: 'joined', peers: 1 }
  draw()
  expect(host.querySelector('.catalog-spinner')).not.toBeNull()

  state.restore = 'restored'
  notifyRestore()
  expect(host.querySelector('.catalog-spinner')).toBeNull()
  expect(host.querySelector('.empty-state')?.textContent).toContain('There are no works yet.')
})

it('replaces the spinner with recovery guidance after 15 seconds', () => {
  vi.useFakeTimers()
  const { state, draw } = setup()
  state.network = { status: 'joined', peers: 0 }
  draw()
  act(() => { vi.advanceTimersByTime(14_999) })
  expect(host.querySelector('.catalog-spinner')).not.toBeNull()
  act(() => { vi.advanceTimersByTime(1) })
  expect(host.querySelector('.catalog-spinner')).toBeNull()
  expect(host.textContent).toContain('Check your connection or reload the page.')
})

it.each([
  [false, 'Request posting access'],
  [true, 'Post a project'],
])('shows the empty catalog and the appropriate action when approval is %s', (approved, action) => {
  const { state, draw } = setup()
  state.approved = approved
  draw()
  const empty = host.querySelector('.empty-state')
  expect(empty?.textContent).toContain('There are no works yet.')
  expect(empty?.querySelector('a[href="#/new"]')?.textContent).toBe(action)
  expect(empty?.textContent?.includes('use the request form')).toBe(!approved)
})

it('shows no matches and clears the search, tag, and recruiting-only filters', async () => {
  const [author] = await identities()
  const project = await upsert(author, { title: 'Summer game', tags: ['summer'] })
  const { state, draw } = setup(deriveCatalog([project], [author.did], Date.now()).projects, '?q=winter&tag=summer')
  state.network = { status: 'joining', peers: 0 }
  draw()
  act(() => host.querySelector<HTMLButtonElement>('.filter-toggle')!.click())
  const query = host.querySelector<HTMLInputElement>('input[type="search"]')!
  const tag = host.querySelector('[role="combobox"][aria-label="Tags"]')!
  const recruiting = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!
  act(() => recruiting.click())
  expect(query.value).toBe('winter')
  expect(tag.textContent).toContain('summer')
  expect(recruiting.checked).toBe(true)
  expect(host.querySelector('.empty-state')?.textContent).toContain('No projects match your filters.')
  const clear = host.querySelector<HTMLButtonElement>('.empty-state button')!
  expect(clear.textContent).toBe('Clear filters')
  act(() => clear.click())
  expect(query.value).toBe('')
  expect(tag.textContent).toContain('All tags')
  expect(recruiting.checked).toBe(false)
  expect(host.textContent).toContain('Summer game')
})

it.each([
  ['ja', '新着', '新着 1 件'],
  ['en', 'New', '1 new work'],
  ['zh', '新增', '1 个新增作品'],
] as const)('marks only works created since the previous visit in %s', async (language, badge, count) => {
  const [author] = await identities()
  const older = await upsert(author, { title: 'Older work', createdAt: 20, updatedAt: 60 })
  const newer = await upsert(author, { title: 'Recent work', projectId: crypto.randomUUID(), createdAt: 50, updatedAt: 50 })
  localStorage.setItem(visitKey, '40')
  const { draw } = setup(deriveCatalog([older, newer], [author.did], Date.now()).projects)
  draw(language)

  expect(host.querySelector('.catalog-toolbar')?.textContent).toContain(count)
  expect(host.querySelectorAll('.new-work-badge')).toHaveLength(1)
  const marker = host.querySelector('.new-work-badge')
  expect(marker?.closest('article')?.querySelector('h2')?.textContent).toBe('Recent work')
  expect(marker?.textContent).toBe(badge)
  expect(marker?.closest('[aria-hidden="true"], [hidden], [inert]')).toBeNull()
})

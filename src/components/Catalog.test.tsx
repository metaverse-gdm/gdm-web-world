import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanguageContext } from '../i18n'
import { deriveCatalog } from '../lib/catalogStore'
import type { NetworkView } from '../lib/network'
import type { Runtime } from '../lib/runtime'
import type { ProjectRecord } from '../lib/wires'
import { identities, upsert } from '../test/fixtures'
import { CatalogPage } from './Catalog'

vi.mock('./ProjectGrid', () => ({
  ProjectGrid: ({ projects }: { projects: ProjectRecord[] }) => <ul>{projects.map(project => <li key={project.projectId}>{project.title}</li>)}</ul>,
}))

let host: HTMLDivElement
beforeEach(() => { host = document.body.appendChild(document.createElement('div')) })
afterEach(() => {
  act(() => render(null, host))
  host.remove()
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
    getCatalog: () => ({ roles: new Map(state.approved ? [['viewer', 'member']] : []) }),
    scopeVault: {
      getView: () => ({ status: state.restore }),
      subscribe(listener: typeof restoreListener) { restoreListener = listener; return () => {} },
    },
  } as unknown as Runtime
  const draw = () => act(() => render(<LanguageContext.Provider value="en">
    <CatalogPage runtime={runtime} projects={projects} groupFor={() => undefined} trackProject={() => {}}
      impressionsActive={false} initialSearch={initialSearch} publicCatalog />
  </LanguageContext.Provider>, host))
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

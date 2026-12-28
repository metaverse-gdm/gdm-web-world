import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DidIdentity } from '../crypto/didIdentity'
import { LanguageContext, messages } from '../i18n'
import type { Language } from '../lib/languages'
import { deriveCatalog } from '../lib/catalogStore'
import type { Runtime } from '../lib/runtime'
import { isRecentWork } from '../lib/projectSearch'
import { makeWire } from '../lib/wires'
import type { CatalogRecord } from '../lib/wires'
import { approve, identities, upsert } from '../test/fixtures'
import { CatalogPage } from './Catalog'
import { WorksPage } from './WorksPage'

const HOUR = 60 * 60_000
const NOW = Date.UTC(2026, 11, 27, 9)
type RestoreStatus = ReturnType<Runtime['scopeVault']['getView']>['status']
let host: HTMLDivElement
let author: DidIdentity, visitor: DidIdentity

beforeEach(async () => {
  [author, visitor] = await identities()
  vi.useFakeTimers({ now: NOW })
  host = document.body.appendChild(document.createElement('div'))
})
afterEach(() => {
  act(() => render(null, host))
  host.remove()
  vi.useRealTimers()
})

const work = (title: string, age: number, overrides: Parameters<typeof upsert>[1] = {}) =>
  upsert(author, { title, projectId: crypto.randomUUID(), createdAt: NOW - age, updatedAt: NOW - age, ...overrides })

function setup(records: CatalogRecord[]) {
  const catalogOf = (values: CatalogRecord[]) => deriveCatalog(values, [author.did], NOW)
  const state = { catalog: catalogOf(records), peers: 1, caughtUp: true, language: 'en' as Language, restore: 'upToDate' as RestoreStatus }
  const listeners = new Set<(view: { status: RestoreStatus }) => void>()
  const runtime = {
    getNetwork: () => ({ status: 'joined', peers: state.peers, ...(state.caughtUp && { caughtUp: true }) }),
    getSelf: () => ({ id: 'viewer' }),
    subscribe: () => () => {},
    getCatalog: () => state.catalog,
    displayNameFor: () => 'Author',
    getProjectReactions: () => [],
    preferences: { get: () => ({}), getFavorites: () => new Set() },
    scopeVault: {
      getView: () => ({ status: state.restore }),
      subscribe(listener: (view: { status: RestoreStatus }) => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    },
  } as unknown as Runtime
  const draw = (page: preact.ComponentChildren) => act(() => render(<LanguageContext.Provider value={state.language}>{page}</LanguageContext.Provider>, host))
  return {
    state,
    setRecords(values: CatalogRecord[]) { state.catalog = catalogOf(values) },
    setRestore(status: RestoreStatus) { state.restore = status; act(() => listeners.forEach(listener => listener({ status }))) },
    drawWorks: () => draw(<WorksPage runtime={runtime} impressionsActive={false} />),
    drawCatalog: (initialSearch?: string) => draw(<CatalogPage runtime={runtime} projects={state.catalog.projects} groupFor={() => undefined}
      impressionsActive={false} initialSearch={initialSearch} />),
  }
}

const titles = () => [...host.querySelectorAll('.card-title')].map(title => title.textContent)
const click = (selector: string) => act(() => host.querySelector<HTMLElement>(selector)!.click())
const type = (value: string) => act(() => {
  const input = host.querySelector<HTMLInputElement>('input[type="search"]')!
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
})
const syncing = () => host.textContent!.includes(messages.en.catalogSyncing)
const toggleRecent = () => click('.works-recent')
const toggleRecentInCatalog = () => click('.recent-filter input')

it('counts exactly 168 hours as recent and one millisecond more as old', () => {
  expect(isRecentWork({ createdAt: NOW - 168 * HOUR }, NOW)).toBe(true)
  expect(isRecentWork({ createdAt: NOW - 168 * HOUR - 1 }, NOW)).toBe(false)
})

it('narrows the directory to works registered within 168 hours and restores everything when released', async () => {
  const { drawWorks } = setup([await work('Fresh', HOUR), await work('Limit', 168 * HOUR), await work('Past', 168 * HOUR + 1)])
  drawWorks()
  const all = titles()
  expect(all).toEqual(expect.arrayContaining(['Fresh', 'Limit', 'Past', 'MistLib']))
  toggleRecent()
  expect(host.querySelector('.works-recent')?.getAttribute('aria-pressed')).toBe('true')
  expect(titles()).toEqual(['Fresh', 'Limit'])
  toggleRecent()
  expect(titles()).toEqual(all)
})

it('judges by the first version, so an edit does not make an old work recent', async () => {
  const old = { projectId: crypto.randomUUID(), createdAt: NOW - 200 * HOUR }
  const { drawWorks } = setup([
    await work('Before edit', 0, { ...old, updatedAt: old.createdAt }), await work('Edited today', 0, { ...old, updatedAt: NOW, rev: 2 }),
  ])
  drawWorks()
  expect(titles()).toContain('Edited today')
  toggleRecent()
  expect(titles()).toEqual([])
})

it('drops a work when it passes the limit while the page is open', async () => {
  const { drawWorks } = setup([await work('Leaving', 168 * HOUR - 1000), await work('Staying', HOUR)])
  drawWorks()
  toggleRecent()
  act(() => { vi.advanceTimersByTime(1000) })
  expect(titles()).toEqual(['Leaving', 'Staying'])
  act(() => { vi.advanceTimersByTime(1) })
  expect(titles()).toEqual(['Staying'])
})

it('uses the current time when it is switched on long after the page opened', async () => {
  const { drawWorks } = setup([await work('Expired since', 167 * HOUR)])
  drawWorks()
  act(() => { vi.advanceTimersByTime(2 * HOUR) })
  toggleRecent()
  expect(titles()).toEqual([])
})

it('combines with the search and kind of the directory', async () => {
  const { drawWorks } = setup([
    await work('Summer game', HOUR, { kind: 'game' }), await work('Summer tool', HOUR, { kind: 'tool' }),
    await work('Winter game', HOUR, { kind: 'game' }), await work('Summer classic', 200 * HOUR, { kind: 'game' }),
  ])
  drawWorks()
  toggleRecent()
  type('summer')
  expect(titles()).toEqual(['Summer game', 'Summer tool'])
  click('.works-filters .kind-tabs button:nth-child(2)')
  expect(titles()).toEqual(['Summer game'])
  toggleRecent()
  expect(titles()).toEqual(['Summer classic', 'Summer game'])
})

it('combines with the search, tag and sort of a creator list and clears with them', async () => {
  const { drawCatalog } = setup([
    await work('Summer one', 3 * HOUR, { tags: ['rpg'], updatedAt: NOW }), await work('Summer two', 2 * HOUR, { tags: ['rpg'] }),
    await work('Summer three', HOUR, { tags: ['puzzle'] }), await work('Winter', HOUR, { tags: ['rpg'] }),
    await work('Summer old', 200 * HOUR, { tags: ['rpg'] }),
  ])
  drawCatalog('?q=summer&tag=rpg')
  expect(titles()).toEqual(['Summer one', 'Summer two', 'Summer old'])
  toggleRecentInCatalog()
  expect(titles()).toEqual(['Summer one', 'Summer two'])
  act(() => render(null, host))
  drawCatalog('?q=summer&tag=rpg&sort=createdAt')
  toggleRecentInCatalog()
  expect(titles()).toEqual(['Summer two', 'Summer one'])

  type('nothing like this')
  expect(host.querySelector('.empty-state')?.textContent).toContain(messages.en.catalogNoMatches)
  expect(syncing()).toBe(false)
  click('.empty-state button')
  expect(host.querySelector<HTMLInputElement>('.recent-filter input')!.checked).toBe(false)
  expect(titles()).toHaveLength(5)
})

it('reports no matches only once the catalog has arrived, and adds works that arrive later', async () => {
  const old = await work('Old', 200 * HOUR)
  const { state, setRecords, setRestore, drawWorks } = setup([old])
  state.peers = 0
  drawWorks()
  expect(syncing()).toBe(false)
  toggleRecent()
  expect(syncing()).toBe(true)
  expect(host.querySelector('.works-empty')).toBeNull()

  state.peers = 1
  setRestore('restoring')
  drawWorks()
  expect(syncing()).toBe(true)
  setRestore('restored')
  expect(syncing()).toBe(false)
  expect(host.querySelector('.works-empty')?.textContent).toBe(messages.en.home.noMatches)

  setRecords([old, await work('Just arrived', HOUR)])
  state.peers = 0
  drawWorks()
  expect(titles()).toEqual(['Just arrived'])
  expect(syncing()).toBe(true)
  toggleRecent()
  expect(syncing()).toBe(false)
})

it('shows syncing beside the creator list while works may still arrive', async () => {
  const { state, drawCatalog } = setup([await work('Old', 200 * HOUR), await work('Fresh', HOUR)])
  state.peers = 0
  drawCatalog()
  expect(syncing()).toBe(false)
  toggleRecentInCatalog()
  expect(syncing()).toBe(true)
  expect(titles()).toEqual(['Fresh'])
})

it('does not call the list empty before the catalog can be read', () => {
  const draw = (failed: boolean) => act(() => render(<LanguageContext.Provider value="en">
    <WorksPage failed={failed} impressionsActive={false} />
  </LanguageContext.Provider>, host))
  draw(false)
  toggleRecent()
  expect(host.querySelector('.works-empty')?.textContent).toBe(messages.en.catalogSyncing)
  draw(true)
  expect(host.querySelector('.works-empty')?.textContent).toBe(messages.en.startupError)
})

const badges = () => [...host.querySelectorAll('.awaiting-feedback-badge')].map(badge => badge.closest('li')!.querySelector('.card-title')!.textContent)
const hint = () => host.querySelector('.awaiting-feedback-hint')

it.each(['ja', 'en', 'zh'] as const)('marks recent works without a response in both lists, only while narrowed (%s)', async language => {
  const answered = await work('Answered', HOUR)
  const { state, drawWorks, drawCatalog } = setup([
    await approve(author, visitor, 'member', 1), await work('Waiting', HOUR), answered, await work('Old', 200 * HOUR),
    await makeWire(visitor, { type: 'gdmw:reaction', projectId: answered.projectId, emoji: '🔥', active: true, updatedAt: NOW }),
  ])
  state.language = language
  for (const [draw, toggle] of [[drawWorks, toggleRecent], [drawCatalog, toggleRecentInCatalog]] as const) {
    act(() => render(null, host))
    draw()
    expect(badges()).toEqual([])
    expect(hint()).toBeNull()
    toggle()
    expect(badges()).toEqual(['Waiting'])
    expect(host.querySelector('.awaiting-feedback-badge')!.textContent).toBe(messages[language].awaitingFeedback)
    expect(hint()!.textContent).toBe(messages[language].awaitingFeedbackHint)
    toggle()
    expect(badges()).toEqual([])
  }
})

it('takes the mark away when a message arrives', async () => {
  const records = [await approve(author, visitor, 'member', 1), await work('Waiting', HOUR)] as const
  const { setRecords, drawWorks } = setup([...records])
  drawWorks()
  toggleRecent()
  expect(badges()).toEqual(['Waiting'])
  setRecords([...records, await makeWire(visitor, { type: 'gdmw:review', projectId: records[1].projectId, reviewId: crypto.randomUUID(), text: 'Nice', createdAt: NOW, updatedAt: NOW })])
  drawWorks()
  expect(titles()).toEqual(['Waiting'])
  expect(badges()).toEqual([])
  expect(hint()!.hasAttribute('data-held')).toBe(true)
  toggleRecent()
  toggleRecent()
  expect(hint()).toBeNull()
})

it('marks nothing while a response may still be on its way', async () => {
  const { state, setRestore, drawWorks } = setup([await work('Waiting', HOUR)])
  drawWorks()
  toggleRecent()
  expect(badges()).toEqual(['Waiting'])
  for (const status of ['searching', 'restoring'] as const) {
    setRestore(status)
    expect(badges()).toEqual([])
  }
  setRestore('restored')
  expect(badges()).toEqual(['Waiting'])
  expect(hint()!.hasAttribute('data-held')).toBe(false)
  state.caughtUp = false
  drawWorks()
  expect(titles()).toEqual(['Waiting'])
  expect(badges()).toEqual([])
  expect(hint()!.hasAttribute('data-held')).toBe(true)
  toggleRecent()
  toggleRecent()
  expect(hint()).toBeNull()
  state.caughtUp = true
  state.peers = 0
  drawWorks()
  expect(badges()).toEqual([])
})

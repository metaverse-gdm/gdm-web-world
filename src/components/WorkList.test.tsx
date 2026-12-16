import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanguageContext } from '../i18n'
import type { Runtime } from '../lib/runtime'
import type { ProjectRecord } from '../lib/wires'
import { CatalogPage } from './Catalog'
import { WORK_LIST_STEP, WorkList } from './WorkList'

const work = (n: number, at = 10_000 - n) => ({
  type: 'gdmw:project-upsert', v: 1, fromId: 'did:key:dummy', projectId: `work-${n}`, title: `Work ${n}`, summary: '', description: '',
  tags: [n % 2 ? 'odd' : 'even'], createdAt: at, updatedAt: at, rev: 1,
}) as unknown as ProjectRecord
const works = (count: number) => Array.from({ length: count }, (_, index) => work(index + 1))

let host: HTMLDivElement
let reachEnd: () => void
let emit: () => void
const runtime = {
  getNetwork: () => ({ status: 'joined', peers: 1 }), getSelf: () => ({ id: 'viewer' }),
  getCatalog: () => ({ profiles: new Map(), roles: new Map() }), getProjectReactions: () => [], displayNameFor: () => undefined,
  preferences: { get: () => ({}) }, scopeVault: { getView: () => ({ status: 'upToDate' }), subscribe: () => () => {} },
  subscribe: (listener: () => void) => { emit = listener; return () => {} },
} as unknown as Runtime
const titles = () => [...host.querySelectorAll('.card-title')].map(card => card.textContent)
const names = (...numbers: number[]) => numbers.map(n => `Work ${n}`)
const upTo = (count: number) => names(...works(count).map((_, index) => index + 1))

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'))
  const watched = new Map<Element, () => void>()
  vi.stubGlobal('IntersectionObserver', class {
    private own = new Set<Element>()
    private callback: IntersectionObserverCallback
    constructor(callback: IntersectionObserverCallback) { this.callback = callback }
    observe(target: Element) {
      this.own.add(target)
      watched.set(target, () => this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver))
    }
    unobserve(target: Element) { this.own.delete(target); watched.delete(target) }
    disconnect() { for (const target of this.own) watched.delete(target); this.own.clear() }
    takeRecords() { return [] }
  })
  reachEnd = () => act(() => { for (const [target, notify] of [...watched]) if (target.matches('.work-list-end')) notify() })
})
afterEach(() => {
  act(() => render(null, host))
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const draw = (projects: ProjectRecord[], { view = 'all', active = true } = {}) => act(() => render(<LanguageContext.Provider value="ja">
  <WorkList projects={projects} view={view} label="作品" runtime={runtime} groupFor={() => undefined} trackProject={() => {}} impressionsActive={active} />
</LanguageContext.Provider>, host))

it('adds works a step at a time until the last one, without a link or button', () => {
  draw(works(30))
  expect(titles()).toEqual(upTo(WORK_LIST_STEP))
  reachEnd()
  expect(titles()).toEqual(upTo(24))
  reachEnd()
  expect(titles()).toEqual(upTo(30))
  expect(host.querySelector('.work-list-end, .work-list-more')).toBeNull()
})

it.each([0, 1, WORK_LIST_STEP])('has nothing more to load with %i works', count => {
  draw(works(count))
  expect(titles()).toHaveLength(count)
  expect(host.querySelector('.work-list-end, .work-list-more')).toBeNull()
})

it('neither repeats nor skips works that sync in between steps', () => {
  draw(works(30))
  reachEnd()
  draw([work(31), ...works(30)])
  expect(titles()).toEqual(names(31, ...works(23).map((_, index) => index + 1)))
  reachEnd()
  expect(titles()).toEqual(names(31, ...works(30).map((_, index) => index + 1)))
})

it('holds the card being read in place, including when sections above grow', () => {
  let above = -1000
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const index = this.parentElement ? [...this.parentElement.children].indexOf(this) : 0
    return new DOMRect(0, this.matches('li') ? above + index * 200 : 0, 100, 200)
  })
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    return above + [...this.parentElement!.children].indexOf(this) * 200
  })
  const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
  draw(works(30))
  emit()
  above += 50
  draw([work(31), work(32), ...works(30)])
  expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 450, behavior: 'instant' })
  // The same works stay drawn below the reader.
  expect(titles()).toEqual(names(31, 32, ...works(WORK_LIST_STEP).map((_, index) => index + 1)))
})

it('keeps the drawn works while a detail is open and starts over for new filters', () => {
  draw(works(50))
  reachEnd()
  draw(works(50), { active: false })
  reachEnd()
  expect(titles()).toHaveLength(24)
  draw(works(50))
  expect(titles()).toHaveLength(24)
  draw(works(50), { view: 'game' })
  expect(titles()).toEqual(upTo(WORK_LIST_STEP))
})

it('searches and sorts every work, not only the drawn ones', () => {
  const projects = new Map(works(50).reverse().map(project => [project.projectId, project]))
  const page = (initialSearch?: string) => act(() => render(<LanguageContext.Provider value="ja">
    <CatalogPage key={initialSearch} runtime={runtime} projects={projects} groupFor={() => undefined} impressionsActive initialSearch={initialSearch} />
  </LanguageContext.Provider>, host))
  page()
  expect(titles()).toEqual(upTo(WORK_LIST_STEP))
  page('q=Work 47')
  expect(titles()).toEqual(['Work 47'])
})

it('offers a small button where automatic loading is unavailable', () => {
  vi.stubGlobal('IntersectionObserver', undefined)
  draw(works(20))
  const button = host.querySelector<HTMLButtonElement>('.work-list-more')!
  expect(button.textContent).toBe('さらに表示')
  act(() => button.click())
  expect(titles()).toEqual(upTo(20))
  expect(document.activeElement?.textContent).toBe('Work 13')
  expect(host.querySelector('.work-list-more')).toBeNull()
})

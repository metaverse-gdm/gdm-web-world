import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanguageContext } from '../i18n'
import { homeStore } from '../lib/launcher/homeStore'
import { createLocalPreferences } from '../lib/localPreferences'
import type { Runtime } from '../lib/runtime'
import type { ProjectRecord } from '../lib/wires'
import { identities, upsert } from '../test/fixtures'
import { HomePage } from './HomePage'

let host: HTMLDivElement
beforeEach(() => {
  localStorage.clear()
  host = document.body.appendChild(document.createElement('div'))
})
afterEach(() => {
  act(() => render(null, host))
  host.remove()
  localStorage.clear()
  vi.restoreAllMocks()
})

function draw(runtime?: Runtime) {
  act(() => render(<LanguageContext.Provider value="en"><HomePage runtime={runtime} /></LanguageContext.Provider>, host))
}
function remount(runtime?: Runtime) {
  act(() => render(null, host))
  draw(runtime)
}
const find = <T extends HTMLElement = HTMLButtonElement>(selector: string) => host.querySelector<T>(selector)!
const click = (selector: string) => act(() => find(selector).click())
function type(selector: string, value: string) {
  const input = find<HTMLInputElement>(selector)
  act(() => {
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
function add(address: string, title = '') {
  type('.home-add input[name="address"]', address)
  type('.home-add input[name="title"]', title)
  click('.home-add button[type="submit"]')
}
const tiles = () => [...host.querySelectorAll('.home-tile-title')].map(element => element.textContent)

it('adds, rejects, edits, reorders and removes shortcuts, and keeps them after a remount', () => {
  draw()
  add('javascript:alert(1)')
  expect(find('.home-add .error').textContent).toBe('Enter an http or https address.')
  add('example.org/path')
  add('https://second.example', 'Second')
  add('third.example', 'Third')
  add('HTTP://Example.org/path/')
  expect(find('.home-add .error').textContent).toBe('That address is already added.')
  expect(tiles()).toEqual(['example', 'Second', 'Third'])
  const link = find<HTMLAnchorElement>('.home-tile')
  expect(link.getAttribute('href')).toBe('https://example.org/path')
  expect(link.target).toBe('_blank')
  expect(link.rel).toBe('noopener noreferrer')
  expect(find('.home-letter').textContent).toBe('E')

  click('.home-arrange')
  click('button[aria-label="Move Third earlier"]')
  expect(tiles()).toEqual(['example', 'Third', 'Second'])
  click('button[aria-label="Move example later"]')
  expect(tiles()).toEqual(['Third', 'example', 'Second'])
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Move example later')
  click('button[aria-label="Move Third earlier"]')
  expect(tiles()).toEqual(['Third', 'example', 'Second'])

  click('button[aria-label="Edit example"]')
  type('.home-edit input[name="title"]', 'Renamed')
  click('.home-edit button[type="submit"]')
  click('button[aria-label="Remove Second"]')
  click('.confirm-dialog button[value="confirm"]')
  expect(tiles()).toEqual(['Third', 'Renamed'])

  remount()
  expect(tiles()).toEqual(['Third', 'Renamed'])
})

it('reorders by drag and drop', () => {
  homeStore.add({ url: 'https://a.example/', title: 'A' })
  homeStore.add({ url: 'https://b.example/', title: 'B' })
  draw()
  const rows = () => host.querySelectorAll<HTMLElement>('.home-tiles > li')
  // Preact keeps the handler name's case when the DOM lacks an `on…` property (happy-dom has no drag events).
  const fire = (target: HTMLElement, name: 'DragStart' | 'Drop') =>
    target.dispatchEvent(new Event(`on${name.toLowerCase()}` in target ? name.toLowerCase() : name, { bubbles: true, cancelable: true }))
  act(() => { fire(rows()[1], 'DragStart') })
  act(() => { fire(rows()[0], 'Drop') })
  expect(tiles()).toEqual(['B', 'A'])
})

it('applies settings to the HOME container and keeps a mist background it cannot show', () => {
  homeStore.setSettings({ backgroundUrl: 'mist:bafyabc' })
  draw()
  click('.home-settings-button')
  expect(find<HTMLElement>('.home-mist-note').textContent).toContain('stored in mist')
  expect(find<HTMLElement>('.home-page').style.backgroundImage).toBe('')
  click('.home-background-form button[type="submit"]')
  click('input[name="tile-style"][value="frosted"]')
  expect(homeStore.get().settings).toMatchObject({ backgroundUrl: 'mist:bafyabc', tileStyle: 'frosted' })

  type('input[name="background"]', 'ftp://example.com/a.png')
  click('.home-background-form button[type="submit"]')
  expect(find<HTMLElement>('.home-background-form .error').textContent).toContain('data:image')
  type('input[name="background"]', 'https://example.com/a.png')
  click('.home-background-form button[type="submit"]')
  type('input[type="color"]', '#112233')

  remount()
  const page = find<HTMLElement>('.home-page')
  expect(page.dataset.tiles).toBe('frosted')
  expect(page.style.backgroundImage).toContain('https://example.com/a.png')
  expect(page.style.getPropertyValue('--home-accent')).toBe('#112233')
  expect(document.body.style.backgroundImage).toBe('')
})

it('previews pasted TC Home data before merging it', () => {
  homeStore.add({ url: 'https://a.example/', title: 'A' })
  draw()
  click('.home-settings-button')
  type('.home-transfer textarea', JSON.stringify({ 'tc-home-sites': JSON.stringify([
    { id: '1', url: 'https://c.example/', title: 'C' }, { id: '2', url: 'https://a.example', title: 'dup' },
  ]) }))
  click('.home-import-check')
  expect(find<HTMLElement>('.home-import-preview').textContent).toContain('1 new, 1 duplicates skipped')
  expect(tiles()).toEqual(['A'])
  click('.home-import-merge')
  expect(tiles()).toEqual(['A', 'C'])
})

it('suggests apps by purpose on the first visit only', () => {
  draw()
  const onboarding = () => host.querySelector<HTMLElement>('.home-onboarding')
  expect(onboarding()).not.toBeNull()
  expect(onboarding()!.querySelector('.home-suggestions')).toBeNull()
  click('.home-onboarding [data-purpose="learning"]')
  const names = [...onboarding()!.querySelectorAll('.home-suggestions strong')].map(element => element.textContent)
  expect(names).toContain('TC Lingo')
  expect(names).not.toContain('TC Chat')
  click('button[aria-label="Add to HOME: TC Lingo"]')
  expect(tiles()).toEqual(['TC Lingo'])
  expect(onboarding()).not.toBeNull()
  click('.home-onboarding-done')
  expect(onboarding()).toBeNull()
  homeStore.remove(homeStore.get().items[0].id)
  remount()
  expect(onboarding()).toBeNull()
  expect(host.textContent).toContain('No shortcuts yet.')
})

async function catalogRuntime() {
  const [author] = await identities()
  const work = await upsert(author, { title: 'AAA world', summary: 'A world', gameUrl: 'https://play.example/' })
  const adult = await upsert(author, { projectId: '190b17ef-7ad2-43e4-b374-351e89cc5c45', title: 'Adult work', contentRating: 'adult' })
  const projects = new Map<string, ProjectRecord>([work, adult].map(record => [record.projectId, record]))
  const trackProject = vi.fn()
  const setPlaying = vi.fn()
  const runtime = {
    getSelf: () => ({ id: 'viewer' }),
    getCatalog: () => ({ projects, profiles: new Map(), roles: new Map() }),
    displayNameFor: () => 'Maker',
    trackProject,
    presence: { setPlaying },
  } as unknown as Runtime
  return { runtime, work, trackProject, setPlaying }
}
const discovered = () => [...host.querySelectorAll('.home-discover .home-work h3')].map(element => element.textContent!)

it('lists TC apps and catalog works alike in one neutral order, without tracking', async () => {
  const { runtime, work, trackProject, setPlaying } = await catalogRuntime()
  draw(runtime)
  const titles = discovered()
  expect(titles).toHaveLength(20)
  expect(titles).toContain('AAA world')
  expect(titles).not.toContain('Adult work')
  expect(titles).toEqual([...titles].sort(new Intl.Collator('en').compare))
  // The catalog work sorts among the apps by title alone.
  expect(titles[0]).toBe('AAA world')

  const card = (title: string) => [...host.querySelectorAll('.home-discover .home-work')]
    .find(element => element.querySelector('h3')!.textContent === title)!
  const gdm = card('AAA world')
  const tc = card('TC Chat')
  for (const element of [gdm, tc]) {
    expect(element.className).toBe('home-work')
    for (const selector of ['a.button.primary', '.home-toggle', '.reaction-favorite', '.home-work-source']) {
      expect(element.querySelector(selector), selector).not.toBeNull()
    }
  }
  expect(gdm.querySelector('.home-work-source')!.textContent).toBe('GDM World · Maker')
  expect(tc.querySelector('.home-work-source')!.textContent).toBe('TC App')
  expect(gdm.querySelector('.home-ai')).toBeNull()
  expect(tc.querySelector('.home-ai')!.textContent).toBe('AI optional')
  expect(tc.querySelector('.home-first-run')).not.toBeNull()

  host.addEventListener('click', event => event.preventDefault())
  act(() => gdm.querySelector<HTMLAnchorElement>('a.button.primary')!.click())
  act(() => gdm.querySelector<HTMLButtonElement>('.reaction-favorite')!.click())
  act(() => tc.querySelector<HTMLButtonElement>('.reaction-favorite')!.click())
  act(() => gdm.querySelector<HTMLButtonElement>('.home-toggle')!.click())
  expect([...createLocalPreferences().getFavorites()]).toEqual([work.projectId, 'url:tik-choco.github.io/tc-chat'])
  expect(homeStore.get().items).toMatchObject([{ workId: work.projectId, url: 'https://play.example/', title: 'AAA world' }])
  expect(gdm.querySelector('.home-toggle')!.getAttribute('aria-pressed')).toBe('true')
  act(() => host.querySelector<HTMLAnchorElement>('.home-tile')!.click())
  expect(trackProject).not.toHaveBeenCalled()
  expect(setPlaying).not.toHaveBeenCalled()

  // Offline, the saved snapshot still opens.
  remount()
  expect(tiles()).toEqual(['AAA world'])
  expect(host.querySelector('.home-tiles .home-detail-link')).toBeNull()
})

it('filters by purpose and AI need without inventing metadata for catalog works', async () => {
  const { runtime } = await catalogRuntime()
  draw(runtime)
  click('.home-discover [data-purpose="connect"]')
  expect(discovered()).toContain('TC Chat')
  expect(discovered()).not.toContain('AAA world')
  expect(discovered()).not.toContain('TC Books')
  click('.home-discover [data-purpose="all"]')
  expect(discovered()).toContain('AAA world')
  click('.home-discover [data-without-ai="true"]')
  expect(discovered()).toContain('TC Books')
  expect(discovered()).toContain('TC Chat')
  expect(discovered()).not.toContain('TC Lingo')
  expect(discovered()).not.toContain('AAA world')
})

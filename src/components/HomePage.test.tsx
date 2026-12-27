import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanguageContext } from '../i18n'
import { createHomeStore, homeStore } from '../lib/launcher/homeStore'
import { createLocalPreferences } from '../lib/localPreferences'
import type { Runtime } from '../lib/runtime'
import type { ProjectRecord } from '../lib/wires'
import { identities, upsert } from '../test/fixtures'
import { clearTheme } from '../theme'
import { HomePage } from './HomePage'
import { WorksPage } from './WorksPage'

let host: HTMLDivElement
beforeEach(() => {
  localStorage.clear()
  host = document.body.appendChild(document.createElement('div'))
})
afterEach(() => {
  vi.unstubAllGlobals()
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
  if (!find('.home-add')) click('.home-add-button')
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
  const link = find<HTMLAnchorElement>('[data-item] .home-tile')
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
  const rows = () => host.querySelectorAll<HTMLElement>('.home-tiles > [data-item]')
  // Preact keeps the handler name's case when the DOM lacks an `on…` property (happy-dom has no drag events).
  const fire = (target: HTMLElement, name: 'DragStart' | 'Drop') =>
    target.dispatchEvent(new Event(`on${name.toLowerCase()}` in target ? name.toLowerCase() : name, { bubbles: true, cancelable: true }))
  act(() => { fire(rows()[1], 'DragStart') })
  act(() => { fire(rows()[0], 'Drop') })
  expect(tiles()).toEqual(['B', 'A'])
  act(() => { homeStore.createFolder('Tools') })
  act(() => { fire(rows()[0], 'DragStart') })
  act(() => { fire(find('.home-folder'), 'Drop') })
  expect(tiles()).toEqual(['A'])
  click('.home-folder')
  expect(find('.home-folder-panel .home-tile-title').textContent).toBe('B')
  act(() => { fire(find('.home-folder-panel [data-item]'), 'DragStart') })
  act(() => { fire(find('.home-add-button'), 'Drop') })
  expect(tiles()).toEqual(['A', 'B'])
  expect(find('.home-folder-panel .home-tile-title')).toBeNull()
})

it('applies settings to the HOME container and keeps a mist background it cannot show', () => {
  homeStore.setSettings({ backgroundUrl: 'mist:bafyabc' })
  draw()
  click('.home-add-button')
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
  click('.home-add-button')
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

it('starts with only World, Plaza, Library and Add, with the form and settings inside a dialog', () => {
  draw()
  expect(host.querySelectorAll('h1')).toHaveLength(1)
  expect(find('h1.sr-only').textContent).toBe('HOME')
  expect([...host.querySelectorAll('.home-tile')].map(tile => tile.textContent)).toEqual(['World', 'Plaza', 'Mugen Library', 'Add'])
  expect(find('.home-world').closest('a')!.getAttribute('href')).toBe('#/')
  expect(find('.home-plaza').closest('a')!.getAttribute('href')).toBe('#/plaza')
  expect(find('.home-library').closest('a')!.getAttribute('href')).toBe('#/library')
  expect(host.querySelector('form, .home-settings, .home-discover, .home-onboarding')).toBeNull()
  expect(homeStore.get().items).toEqual([])
  click('.home-add-button')
  expect(find<HTMLDialogElement>('dialog').open).toBe(true)
  expect(find('.home-find').getAttribute('href')).toBe('#/works')
  expect(document.activeElement).toBe(find('.home-add input'))
  click('[aria-label="Close"]')
  expect(document.activeElement).toBe(find('.home-add-button'))
})

it('creates, opens, renames and deletes a folder, moving shortcuts both ways', () => {
  const item = homeStore.add({ title: 'TC Chat', url: 'https://tik-choco.github.io/tc-chat/' })!
  draw()
  const arrange = () => { click('.home-add-button'); click('.home-arrange') }
  const move = (folder: string) => {
    const input = find<HTMLSelectElement>('select[aria-label="Move TC Chat to"]')
    act(() => {
      input.value = folder
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
  }
  arrange()
  type('.home-folder-form input', 'Friends')
  click('.home-folder-form button')
  const id = homeStore.get().folders[0].id
  move(id)
  expect(tiles()).toEqual([])
  click('[aria-label="Close"]')
  const trigger = find('.home-folder')
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(trigger.querySelectorAll('.folder-icon > span')).toHaveLength(1)
  click('.home-folder')
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  expect(find('.home-folder-panel .home-letter').textContent).toBe('C')
  expect(find('[data-ai="optional"]').title).toBe('Some features need AI')
  expect(find('[data-item] a').title).toContain('chat')
  click('[aria-label="Close folder"]')
  expect(document.activeElement).toBe(trigger)
  expect(tiles()).toEqual([])
  arrange()
  click('[aria-label="Edit Friends"]')
  type('.home-row .home-folder-form input', 'Social')
  click('.home-row .home-folder-form button')
  move('')
  expect(tiles()).toEqual(['TC Chat'])
  move(id)
  click('[aria-label="Remove Social"]')
  click('button[value="confirm"]')
  remount()
  expect(find('.home-folder')).toBeNull()
  expect(tiles()).toEqual(['TC Chat'])
  expect(homeStore.get().items[0].id).toBe(item.id)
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
function works(runtime?: Runtime) {
  act(() => render(<LanguageContext.Provider value="en"><WorksPage runtime={runtime} impressionsActive /></LanguageContext.Provider>, host))
}
const discovered = () => [...host.querySelectorAll('.works-card h2')].map(element => element.textContent!)

it('mixes TC apps with visible creator works and saves a launcher that also works offline', async () => {
  const { runtime, work, trackProject, setPlaying } = await catalogRuntime()
  works(runtime)
  const titles = discovered()
  expect(titles).toHaveLength(20)
  expect(titles[0]).toBe('AAA world')
  expect(titles).not.toContain('Adult work')
  expect(titles).toEqual([...titles].sort(new Intl.Collator('en').compare))
  const gdm = find(`[data-project="${work.projectId}"]`)
  expect(gdm.querySelector('[data-ai]')).toBeNull()
  expect(gdm.querySelector('a')!.getAttribute('href')).toBe(`#/p/${work.projectId}`)
  expect(find('[data-work$="/tc-books"] [data-ai="none"]').textContent).toBe('No AI needed')
  click('button[aria-label="Add to HOME: AAA world"]')
  expect(homeStore.get().items).toMatchObject([{ workId: work.projectId, url: 'https://play.example/', title: 'AAA world' }])
  expect(gdm.querySelector('.home-toggle')!.getAttribute('aria-pressed')).toBe('true')
  expect(trackProject).not.toHaveBeenCalled()
  expect(setPlaying).not.toHaveBeenCalled()
  remount()
  expect(tiles()).toEqual(['AAA world'])
  expect(hrefs()).toEqual(['https://play.example/'])
  click('.home-add-button')
  click('.home-arrange')
  expect(find('.home-detail-link').getAttribute('href')).toBe(`#/p/${work.projectId}`)
})

it('combines text, kind, purpose and usable without AI, including deselection and no matches', async () => {
  const { runtime } = await catalogRuntime()
  works(runtime)
  expect(find<HTMLInputElement>('input[type="search"]').placeholder).toBe('Search works and apps')
  expect(host.querySelector('.filter-toggle, .filter-reveal')).toBeNull()
  click('[data-purpose="connect"]')
  expect(discovered()).toContain('TC Chat')
  expect(discovered()).not.toContain('AAA world')
  expect(discovered()).not.toContain('TC Books')
  click('.works-no-ai')
  expect(discovered()).toContain('TC Chat')
  expect(discovered()).toContain('TC Space')
  click('.kind-tabs button:nth-child(2)')
  expect(discovered()).toEqual(['TC Space'])
  type('input[type="search"]', 'missing')
  expect(find('.works-empty').textContent).toBe('No matches')
  click('.search-clear')
  click('[data-purpose="connect"]')
  expect(discovered()).toContain('魔法使いユーナ')
  expect(discovered()).not.toContain('AAA world')
  click('.works-no-ai')
  expect(discovered()).toContain('AAA world')
  click('.kind-tabs button:nth-child(3)')
  expect(discovered()).not.toContain('TC Space')
  type('input[type="search"]', 'research papers')
  expect(discovered()).toContain('TC Papers')
  click('button[aria-label="Add to HOME: TC Papers"]')
  expect(homeStore.get().items[0].title).toBe('TC Papers')
})

it('keeps apps with features that work without AI and says which features need it', async () => {
  const { runtime } = await catalogRuntime()
  works(runtime)
  expect(host.querySelector('.works-hint')).toBeNull()
  click('.works-no-ai')
  expect(find('.works-hint').textContent).toContain('Each card shows which features need AI')
  expect(discovered()).toEqual(expect.arrayContaining(['TC Meeting', 'TC Translate', 'TC Presenter', 'TC Lingo', 'TC Books']))
  // A work without AI information is not claimed to work without it.
  expect(discovered()).not.toContain('AAA world')
  const lines = (app: string) => [...host.querySelectorAll(`[data-work$="/${app}"] .works-ai div`)].map(line => line.textContent)
  expect(lines('tc-meeting')).toEqual(['Without AIRecord and play back the audio', 'Needs AITranscription and minutes'])
  // Adding and reviewing cards needs no AI, but the card still says that the main practice does.
  expect(lines('tc-lingo')).toEqual(['Without AIAdd word cards by hand and review them  (opens in a new tab)',
    'Needs AIMain practice: writing corrections, reading passages and conversation'])
  expect(find('[data-work$="/tc-lingo"] .works-ai a').getAttribute('href')).toBe('https://tik-choco.github.io/tc-lingo/#/cards')
  expect(find('[data-work$="/tc-translate"] .works-ai a').getAttribute('href')).toBe('https://tik-choco.github.io/tc-translate/#kanji')
  type('input[type="search"]', 'kanji')
  expect(discovered()).toEqual(['TC Translate'])
})

it('says on the card that the BOOTH game is a Windows download and not a browser game', async () => {
  const { runtime } = await catalogRuntime()
  works(runtime)
  expect([...host.querySelectorAll('.works-device')].map(line => line.textContent))
    .toEqual(['Windows download. Not playable in a browser. Mac support is unconfirmed.'])
  expect(find('[data-work*="booth.pm"] .works-device')).not.toBeNull()
  type('input[type="search"]', 'windows')
  expect(discovered()).toEqual(['魔法使いユーナ'])
})

const hrefs = () => [...host.querySelectorAll('[data-item] .home-tile')].map(element => element.getAttribute('href'))

it('launches stored addresses with no runtime at all, and has no bookmark buttons', () => {
  homeStore.add({ url: 'https://play.example/world', title: 'World', workId: '190b17ef-7ad2-43e4-b374-351e89cc5c44' })
  homeStore.add({ url: 'https://a.example:8080/#/app', title: 'App' })
  draw()
  expect(hrefs()).toEqual(['https://play.example/world', 'https://a.example:8080/#/app'])
  expect(host.querySelector('.reaction-favorite')).toBeNull()
})

it('moves favorites to HOME once, and does not bring a removed one back', async () => {
  const { runtime, work } = await catalogRuntime()
  createLocalPreferences().addFavorites(['url:a.example/new#/x', work.projectId])
  const stored = localStorage.getItem('gdm-world:favorites:v1')
  draw()
  expect(tiles()).toEqual(['a'])
  click('.home-add-button')
  expect(find<HTMLElement>('.home-favorites-pending').textContent).toBe('Favorites that move to HOME once the works list loads: 1')
  expect(host.querySelector('.home-onboarding')).toBeNull()
  act(() => render(<LanguageContext.Provider value="en"><HomePage failed /></LanguageContext.Provider>, host))
  expect(find<HTMLElement>('.home-favorites-pending').textContent).toBe('Favorites that move to HOME at the next successful connection: 1')

  remount(runtime)
  expect(tiles()).toEqual(['a', 'AAA world'])
  expect(hrefs()).toEqual(['https://a.example/new#/x', 'https://play.example/'])
  expect(host.querySelector('.home-favorites-pending')).toBeNull()

  act(() => homeStore.remove(homeStore.get().items[1].id))
  remount(runtime)
  expect(tiles()).toEqual(['a'])
  expect(localStorage.getItem('gdm-world:favorites:v1')).toBe(stored)

  // A work the loaded catalog does not have yet stays visible as waiting.
  createLocalPreferences().addFavorites(['99999999-2222-4333-8444-555555555555'])
  remount(runtime)
  click('.home-add-button')
  expect(find<HTMLElement>('.home-favorites-pending').textContent).toBe('Favorites that move to HOME once the works list loads: 1')
})

it('moves the favorites of an imported GDM World file onto HOME', () => {
  draw()
  click('.home-add-button')
  click('.home-settings-button')
  type('.home-transfer textarea', JSON.stringify({ format: 'gdm-world-home', v: 1, items: [], settings: {}, favorites: ['url:a.example/x'] }))
  click('.home-import-check')
  click('.home-import-merge')
  expect(hrefs()).toEqual(['https://a.example/x'])
})

it('imports an uploaded TC Home export file with its theme and warns about the mist background', async () => {
  const sites = ['c', 'a', 'b'].map(id => ({ id, url: `https://${id}.example/`, title: id, hostname: `${id}.example`, addedAt: 1 }))
  const settings = { theme: 'dark', backgroundUrl: 'mist:bafyabc', tileStyle: 'frosted', accentColor: '#2563eb' }
  const text = JSON.stringify({ format: 'tc-home-export', version: 1, exportedAt: 5, sites, settings }, null, 2)
  draw()
  click('.home-add-button')
  click('.home-settings-button')
  expect(find<HTMLAnchorElement>('.home-tc-link').href).toBe('https://tik-choco.github.io/tc-home/')
  // The public TC Home can lag behind this guide, so the missing menu item is explained too.
  expect(find<HTMLElement>('.home-transfer-unavailable').textContent).toContain('does not support exporting yet')
  const input = find<HTMLInputElement>('.home-transfer input[type="file"]')
  Object.defineProperty(input, 'files', { configurable: true, value: [new File([text], 'tc-home-2026-12-11.json')] })
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })) })
  await vi.waitFor(() => expect(host.querySelector('.home-import-preview')).not.toBeNull())
  expect(find<HTMLElement>('.home-import-preview').textContent).toContain('3 new, 0 duplicates skipped')
  expect(find<HTMLElement>('.home-import-mist').textContent).toContain('P2P storage')
  expect(find<HTMLInputElement>('.home-import-theme input').checked).toBe(true)

  click('.home-import-merge')
  expect(tiles()).toEqual(['c', 'a', 'b'])
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(localStorage.getItem('tc-theme')).toBe('dark')
  const status = find<HTMLElement>('.home-transfer [role="status"]').textContent
  expect(status).toContain('Shortcuts added: 3.')
  expect(status).toContain('Your TC Home data is untouched.')
  expect(status).toContain('Set an image URL again')

  // TC Home's default "auto" keeps the choice made here unless the viewer asks for it.
  type('.home-transfer textarea', text.replace('"dark"', '"auto"'))
  click('.home-import-check')
  expect(find<HTMLInputElement>('.home-import-theme input').checked).toBe(false)
  click('.home-import-merge')
  expect(localStorage.getItem('tc-theme')).toBe('dark')
  // Checked, "follow the device" forgets the manual choice.
  type('.home-transfer textarea', text.replace('"dark"', '"auto"'))
  click('.home-import-check')
  click('.home-import-theme input')
  click('.home-import-merge')
  expect(localStorage.getItem('tc-theme')).toBeNull()
  expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
})

/** Makes storing one key fail, as with a full quota, until the returned function is called. */
function blockWrites(blocked: string) {
  const real = localStorage
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => real.getItem(key),
    removeItem: (key: string) => real.removeItem(key),
    setItem(key: string, value: string) {
      if (key === blocked) throw new DOMException('full', 'QuotaExceededError')
      real.setItem(key, value)
    },
  })
  return () => { vi.unstubAllGlobals() }
}

it.each(['gdm-world:home:v1', 'gdm-world:favorites:v1'])('keeps HOME and the preview when %s cannot be stored, then imports on retry', blocked => {
  draw()
  add('https://old.example/', 'Old')
  const stored = localStorage.getItem('gdm-world:home:v1')
  click('.home-add-button')
  click('.home-settings-button')
  type('.home-transfer textarea', JSON.stringify({
    format: 'gdm-world-home', v: 1, settings: { accentColor: '#123456' }, favorites: ['url:fav.example/x'],
    items: ['a', 'b'].map(id => ({ id, url: `https://${id}.example/`, title: id })),
  }))
  click('.home-import-check')

  const allow = blockWrites(blocked)
  for (const button of ['.home-import-replace', '.home-import-merge']) {
    click(button)
    expect(find<HTMLElement>('.home-transfer [role="alert"]').textContent).toContain('HOME is unchanged')
    expect(host.querySelector('.home-transfer [role="status"]')).toBeNull()
    expect(host.querySelector('.home-import-preview')).not.toBeNull()
    expect(find<HTMLTextAreaElement>('.home-transfer textarea').value).not.toBe('')
    expect(tiles()).toEqual(['Old'])
    expect(localStorage.getItem('gdm-world:home:v1')).toBe(stored)
    expect(localStorage.getItem('gdm-world:favorites:v1')).toBeNull()
    expect(createHomeStore().get()).toEqual(homeStore.get())
  }

  allow()
  click('.home-import-merge')
  expect(host.querySelector('.home-transfer [role="alert"]')).toBeNull()
  expect(find<HTMLElement>('.home-transfer [role="status"]').textContent).toContain('Shortcuts added: 2.')
  expect(tiles().slice(0, 3)).toEqual(['Old', 'a', 'b'])
  expect(hrefs()).toContain('https://fav.example/x')
  expect(createHomeStore().get()).toEqual(homeStore.get())
})

it('says so when only the imported theme could not be stored', () => {
  draw()
  click('.home-add-button')
  click('.home-settings-button')
  type('.home-transfer textarea', JSON.stringify({ format: 'tc-home-export', version: 1, sites: [], settings: { theme: 'dark' } }))
  click('.home-import-check')
  blockWrites('tc-theme')
  click('.home-import-merge')
  expect(find<HTMLElement>('.home-transfer [role="status"]').textContent).toContain('The theme could not be saved')
  act(() => { clearTheme() })
})

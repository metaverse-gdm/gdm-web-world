import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { LanguageContext } from '../i18n'
import { deriveCatalog, projectGroup, projectReactions } from '../lib/catalogStore'
import { initLastVisit } from '../lib/lastVisit'
import { createLocalPreferences } from '../lib/localPreferences'
import type { Runtime } from '../lib/runtime'
import { makeWire } from '../lib/wires'
import { approve, identities, PROJECT_ID, upsert } from '../test/fixtures'
import { CatalogPage } from './Catalog'
import { GardenPage } from './GardenPage'

let host: HTMLDivElement | undefined
let stopVisit: (() => void) | undefined
afterEach(() => {
  if (host) { act(() => render(null, host!)); host.remove(); host = undefined }
  stopVisit?.()
  stopVisit = undefined
  localStorage.clear()
  vi.restoreAllMocks()
})

async function setup(compact = false) {
  const [viewer, author, reviewer, dormant] = await identities()
  const now = Date.now()
  const records = await Promise.all([
    approve(viewer, author, 'member', now - 100000),
    approve(viewer, reviewer, 'member', now - 100000),
    approve(viewer, dormant, 'member', now - 100000),
    makeWire(viewer, { type: 'gdmw:profile', displayName: '私', updatedAt: now - 100000 }),
    makeWire(author, { type: 'gdmw:profile', displayName: '桜', updatedAt: now - 100000 }),
    makeWire(reviewer, { type: 'gdmw:profile', displayName: '楓', bio: '感想を書くのが好き', updatedAt: now - 100000 }),
    upsert(viewer, { title: 'My project', tags: [], createdAt: now - 10000, updatedAt: now - 10000 }),
    ...(['game', 'tool', 'art', undefined, 'game', 'tool', 'art'] as const).map((kind, index) => upsert(author, {
      projectId: crypto.randomUUID(), title: `${kind ?? 'uncategorized'} ${index}`, tags: [], kind,
      createdAt: now - 9000 + index * 1000, updatedAt: index === 0 ? now - 2000 : now - 9000 + index * 1000,
    })),
    makeWire(reviewer, { type: 'gdmw:review', projectId: PROJECT_ID, reviewId: crypto.randomUUID(), text: 'Nice!', createdAt: now - 1000, updatedAt: now - 1000 }),
  ])
  const catalog = deriveCatalog(records, [viewer.did], now)
  const runtime = {
    getNetwork: () => ({ status: 'joined', peers: 1 }),
    scopeVault: { getView: () => ({ status: 'upToDate' }), subscribe: () => () => {} },
    getCatalog: () => catalog, getSelf: () => ({ id: viewer.did }),
    getPresence: () => undefined,
    displayNameFor: () => undefined, subscribe: () => () => {}, preferences: createLocalPreferences(),
    groupFor: (project: Parameters<typeof projectGroup>[1]) => projectGroup(catalog, project),
    trackProject: vi.fn(), getProjectReactions: (id: string) => projectReactions(catalog, id, viewer.did),
  } as unknown as Runtime
  const matchMedia = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation(query => {
    const media = matchMedia(query)
    if (query === '(max-width: 900px)') vi.spyOn(media, 'matches', 'get').mockReturnValue(compact)
    return media
  })
  stopVisit = initLastVisit()
  host = document.body.appendChild(document.createElement('div'))
  return { host, runtime, catalog, reviewer }
}

it('renders the garden, activity-ordered members, six works and linked notices; expands the feed', async () => {
  const { runtime, host, reviewer } = await setup()
  act(() => render(<LanguageContext.Provider value="ja"><GardenPage runtime={runtime} /></LanguageContext.Provider>, host))
  expect(host.querySelector('.garden-hero h1')?.textContent).toBe('楽しさ紡ぐ霧幻庭園')
  const heroActions = host.querySelectorAll('.garden-hero-copy a, .garden-hero-copy button')
  expect(heroActions).toHaveLength(1)
  expect(heroActions[0].getAttribute('href')).toBe('#/works')
  expect(heroActions[0].textContent).toBe('作品を探す')
  expect(host.querySelector('.garden-presence-chip')?.getAttribute('href')).toBe(`#/u/${reviewer.did}`)
  expect(host.querySelectorAll('.garden-member-row li')).toHaveLength(4)
  expect(host.querySelector('.garden-member-row .garden-member-name')?.textContent).toBe('楓')
  expect(host.querySelector('.garden-hero a[href^="http"]')).toBeNull()
  expect([...host.querySelectorAll('.garden-works .work-grid > li .card-title')].map(card => card.textContent))
    .toEqual(['art 6', 'tool 5', 'game 4', 'uncategorized 3', 'art 2', 'tool 1'])
  expect(host.querySelector('.garden-works a[href="#/works"]')).toBeNull()
  expect(host.querySelector('.garden-news h2')?.textContent).toBe('庭園からのお便り')
  expect(host.querySelector('.garden-narration p')?.textContent).toBe('ようこそ！庭園をのぞいてみよう')
  const feedItems = () => host.querySelectorAll('.garden-news > .garden-feed .garden-feed-item')
  expect(feedItems()).toHaveLength(5)
  const mine = host.querySelector('.garden-feed-item[data-mine="true"]')!
  expect(mine.textContent).toContain('楓さんから「My project」に感想が届きました')
  expect(mine.querySelector(`a[href="#/u/${reviewer.did}"]`)).not.toBeNull()
  expect(mine.querySelector(`a[href="#/p/${PROJECT_ID}"]`)?.textContent).toBe('My project')
  expect(mine.querySelector('time')?.textContent).toContain('秒前')
  const toggle = host.querySelector<HTMLButtonElement>('.garden-news > .garden-feed-toggle')!
  act(() => toggle.click())
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(feedItems()).toHaveLength(11)
  act(() => toggle.click())
  expect(feedItems()).toHaveLength(5)
})

it('keeps the Garden and Works free of app launch cards while the catalog syncs', async () => {
  const { host, runtime, catalog } = await setup(true)
  const projects = [...catalog.projects]
  catalog.projects.clear()
  const network = runtime.getNetwork()
  const getNetwork = vi.spyOn(runtime, 'getNetwork').mockReturnValue({ ...network, peers: 0 })
  const renderGarden = () => act(() => render(<LanguageContext.Provider value="en"><GardenPage runtime={runtime} /></LanguageContext.Provider>, host))

  renderGarden()
  expect(host.querySelector('.garden-works .catalog-placeholder-grid')).not.toBeNull()
  expect(host.querySelector('.featured-app-section, a[href*="/tc-"]')).toBeNull()

  for (const [id, project] of projects) catalog.projects.set(id, project)
  getNetwork.mockReturnValue(network)
  renderGarden()
  expect(host.querySelector('.catalog-placeholder-grid')).toBeNull()
  expect(host.querySelectorAll('.garden-works .work-grid > li')).toHaveLength(6)
  expect(host.querySelector('.featured-app-section, a[href*="/tc-"]')).toBeNull()

  act(() => render(<LanguageContext.Provider value="en"><CatalogPage runtime={runtime} projects={catalog.projects}
    trackProject={runtime.trackProject} groupFor={runtime.groupFor} impressionsActive /></LanguageContext.Provider>, host))
  expect(host.querySelectorAll('.work-grid > li')).toHaveLength(projects.length)
  expect(host.querySelector('.featured-app-section')).toBeNull()
  expect(host.textContent).not.toContain('TC Papers')
})

it('shares category filters between garden and catalog and keeps unclassified works in All', async () => {
  const { runtime, host, catalog } = await setup(true)
  const titles = () => [...host.querySelectorAll('.card-title')].map(card => card.textContent)
  const selectKind = (label: string) => act(() => [...host.querySelectorAll<HTMLButtonElement>('.kind-tabs button')].find(button => button.textContent === label)!.click())
  act(() => render(<LanguageContext.Provider value="en"><GardenPage runtime={runtime} /></LanguageContext.Provider>, host))
  expect(host.querySelectorAll('.garden-news > .garden-feed .garden-feed-item')).toHaveLength(3)
  selectKind('Game')
  expect(titles()).toEqual(['game 4', 'game 0'])
  const sort = host.querySelector<HTMLButtonElement>('.garden-works-toolbar [role="combobox"]')!
  act(() => sort.click())
  const sortOptions = document.getElementById(sort.getAttribute('aria-controls')!)!
  act(() => [...sortOptions.querySelectorAll<HTMLElement>('[role="option"]')].find(option => option.textContent === 'Updated')!.click())
  expect(titles()).toEqual(['game 0', 'game 4'])
  selectKind('Tool')
  expect(titles()).toEqual(['tool 5', 'tool 1'])
  selectKind('Art')
  expect(titles()).toEqual(['art 6', 'art 2'])
  selectKind('All')
  expect(titles()).toContain('uncategorized 3')
  act(() => render(<LanguageContext.Provider value="en"><CatalogPage runtime={runtime} projects={catalog.projects}
    trackProject={runtime.trackProject} groupFor={runtime.groupFor} impressionsActive /></LanguageContext.Provider>, host))
  expect(titles()).toContain('uncategorized 3')
  selectKind('Game')
  expect(titles()).toEqual(['game 0', 'game 4'])
  act(() => host.querySelector<HTMLButtonElement>('.filter-toggle')!.click())
  const input = host.querySelector<HTMLInputElement>('input[type="search"]')!
  act(() => { input.value = 'game 0'; input.dispatchEvent(new InputEvent('input', { bubbles: true })) })
  expect(titles()).toEqual(['game 0'])
})

it.each([
  ['ja', ['すべて', 'ゲーム', 'ツール', 'アート']],
  ['zh', ['全部', '游戏', '工具', '艺术']],
] as const)('labels the %s category filters with the category names in garden and works', async (language, labels) => {
  const { runtime, host, catalog } = await setup(true)
  const kindLabels = () => [...host.querySelectorAll('.kind-tabs button')].map(button => button.textContent)
  act(() => render(<LanguageContext.Provider value={language}><GardenPage runtime={runtime} /></LanguageContext.Provider>, host))
  expect(kindLabels()).toEqual(labels)
  act(() => render(<LanguageContext.Provider value={language}><CatalogPage runtime={runtime} projects={catalog.projects}
    trackProject={runtime.trackProject} groupFor={runtime.groupFor} impressionsActive /></LanguageContext.Provider>, host))
  expect(kindLabels()).toEqual(labels)
})

it('puts online members first in both garden member views without losing their activity label', async () => {
  const { host, runtime, catalog } = await setup()
  const dormant = [...catalog.roles.keys()].find(did => !catalog.profiles.has(did))!
  vi.spyOn(runtime, 'getPresence').mockImplementation(did => did === dormant
    ? { activity: 'playing', since: 1, lastSeen: Date.now(), nodes: new Set(['node']) } : undefined)
  act(() => render(<LanguageContext.Provider value="en"><GardenPage runtime={runtime} /></LanguageContext.Provider>, host))
  for (const selector of ['.garden-presence-chip', '.garden-member-card']) {
    const first = host.querySelector(selector)!
    expect(first.getAttribute('href')).toBe(`#/u/${dormant}`)
    expect(first.querySelector('.presence-dot')?.getAttribute('aria-label')).toBe('Playing')
    expect(first.querySelector('.member-status')?.textContent).toBe('Playing')
    expect(first.textContent).not.toContain(dormant.slice(0, 15))
  }
})

it('keeps the garden welcoming when there are no members, works or notices', async () => {
  const { host, runtime, catalog } = await setup()
  catalog.roles.clear()
  catalog.projects.clear()
  catalog.approvedAt.clear()
  act(() => render(<LanguageContext.Provider value="en"><GardenPage runtime={runtime} /></LanguageContext.Provider>, host))
  expect(host.querySelector('.garden-presence-chip')).toBeNull()
  expect(host.querySelector('.garden-main .empty-state')?.textContent).toBe('Friends will gather here soon.')
  expect(host.querySelector('.garden-section-link')).toBeNull()
  expect(host.querySelector('.garden-feed')).toBeNull()
  expect(host.querySelector('.garden-feed-toggle')).toBeNull()
  expect(host.querySelector('.garden-works .empty-state')).not.toBeNull()
})

it.each([
  ['joining the network', 'joining', 0, 'upToDate'],
  ['waiting for peers', 'joined', 0, 'upToDate'],
  ['restoring saved data', 'joined', 1, 'restoring'],
] as const)('withholds the friends empty state and See all while %s', async (_, status, peers, restore) => {
  const { host, runtime, catalog } = await setup()
  catalog.roles.clear()
  catalog.projects.clear()
  catalog.approvedAt.clear()
  vi.spyOn(runtime, 'getNetwork').mockReturnValue({ ...runtime.getNetwork(), status, peers })
  vi.spyOn(runtime.scopeVault, 'getView').mockReturnValue({ ...runtime.scopeVault.getView(), status: restore })
  act(() => render(<LanguageContext.Provider value="en"><GardenPage runtime={runtime} /></LanguageContext.Provider>, host))
  expect(host.querySelector('.garden-works .catalog-placeholder-grid')).not.toBeNull()
  expect(host.textContent).not.toContain('Friends will gather here soon.')
  expect(host.querySelector('.garden-section-link')).toBeNull()
})

it('links to all friends when the catalog has members', async () => {
  const { host, runtime } = await setup()
  act(() => render(<LanguageContext.Provider value="en"><GardenPage runtime={runtime} /></LanguageContext.Provider>, host))
  expect(host.querySelector('.garden-section-link')?.getAttribute('href')).toBe('#/people')
})

it('tells the author what a reaction with a meaning says and leaves other emojis as they are', async () => {
  const { host, runtime, catalog, reviewer } = await setup()
  const at = Date.now()
  const sent = await Promise.all(['🛠️', '👍'].map(emoji => makeWire(reviewer, {
    type: 'gdmw:reaction', projectId: PROJECT_ID, emoji, active: true, updatedAt: at,
  })))
  catalog.reactions.set(PROJECT_ID, {
    byAuthor: new Map([[reviewer.did, new Map(sent.map(record => [record.emoji, record]))]]), firstReacted: new Map(sent.map(record => [record.emoji, at])),
  })
  act(() => render(<LanguageContext.Provider value="ja"><GardenPage runtime={runtime} /></LanguageContext.Provider>, host))
  const news = host.querySelector('.garden-unread')!.textContent
  expect(news).toContain('楓さんが「My project」に🛠️（自分も作りたくなった）を送りました')
  expect(news).toContain('楓さんが「My project」に👍を送りました')
})

it('shows feedback signed before the previous visit beyond the feed limits until it is confirmed', async () => {
  const { host, runtime, catalog, reviewer } = await setup()
  const now = Date.now()
  // Signed long before the previous visit, but only now in the catalog.
  const reviews = await Promise.all(Array.from({ length: 34 }, (_, index) => makeWire(reviewer, {
    type: 'gdmw:review', projectId: PROJECT_ID, reviewId: crypto.randomUUID(), text: `Late ${index}`,
    createdAt: now - 60000 - index, updatedAt: now - 60000 - index,
  })))
  catalog.reviews.set(PROJECT_ID, reviews)
  stopVisit?.()
  localStorage.setItem('gdm-world:last-visit:v1', String(now - 500))
  stopVisit = initLastVisit()
  act(() => render(<LanguageContext.Provider value="ja"><GardenPage runtime={runtime} /></LanguageContext.Provider>, host))
  const panel = () => host.querySelector('.garden-unread')
  const items = () => [...host.querySelectorAll('.garden-unread .garden-feed-item')]
  const button = (label: string) => [...panel()!.querySelectorAll('button')].find(element => element.textContent === label)!
  expect(host.querySelector('.garden-narration p')?.textContent).toBe('あなたの作品に感想が届いてるよ')
  expect(panel()?.querySelector('h3')?.textContent).toBe('未確認の感想・リアクション 34件')
  expect(items()).toHaveLength(5)
  expect(items()[0].textContent).toContain('Late 0')
  // Only what was on screen is confirmed.
  act(() => button('表示中の5件を確認済みにする').click())
  expect(panel()?.querySelector('h3')?.textContent).toBe('未確認の感想・リアクション 29件')
  expect(items()[0].textContent).toContain('Late 5')
  expect(document.activeElement?.id).toBe('garden-news-title')
  act(() => button('残りも表示').click())
  expect(items()).toHaveLength(29)
  expect(items().at(-1)?.textContent).toContain('Late 33')
  act(() => button('表示中の29件を確認済みにする').click())
  expect(panel()).toBeNull()
  expect(host.querySelector('.garden-narration p')?.textContent).toBe('おかえり！庭園は今日も穏やかだよ')
})

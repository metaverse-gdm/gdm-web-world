import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { LanguageContext, type Language } from '../i18n'
import { deriveCatalog, projectGroup, projectReactions } from '../lib/catalogStore'
import { initLastVisit } from '../lib/lastVisit'
import { createLocalPreferences } from '../lib/localPreferences'
import type { Runtime } from '../lib/runtime'
import { makeWire } from '../lib/wires'
import { approve, identities, PROJECT_ID, upsert } from '../test/fixtures'
import { CatalogPage } from './Catalog'
import { FeaturedApps } from './FeaturedApps'
import { GardenPage } from './GardenPage'
import { ToastProvider } from './Toast'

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

it.each([
  ['ja', '研究の問い：光は植物の成長に影響する？', '根拠：光の量を変えて植物の成長を測定'],
  ['en', 'Research question: Does light affect plant growth?', 'Evidence: Growth measurements at different light levels'],
  ['zh', '研究问题：光照会影响植物生长吗？', '证据：不同光照条件下的生长测量结果'],
] as const)('renders the TC Papers preview as two ordered steps in %s', (language, question, evidence) => {
  const container = host = document.body.appendChild(document.createElement('div'))
  act(() => render(<LanguageContext.Provider value={language}><FeaturedApps /></LanguageContext.Provider>, container))

  const steps = container.querySelectorAll('ol.featured-app-diagram > li')
  expect(steps).toHaveLength(2)
  expect(steps[0].textContent).toBe(question)
  const arrow = steps[1].querySelector('span')
  expect(arrow?.textContent).toBe('→')
  expect(arrow?.getAttribute('aria-hidden')).toBe('true')
  expect(steps[1].lastChild?.textContent).toBe(evidence)
})

it.each([
  ['ja', '以下のリンクを選択して、手動でコピーしてください。'],
  ['en', 'Select and copy the link below.'],
  ['zh', '请选择下方链接并手动复制。'],
] as const)('offers manual copying in %s when clipboard access fails', async (language, instruction) => {
  const container = host = document.body.appendChild(document.createElement('div'))
  const availableClipboard = navigator.clipboard
  const writeText = vi.spyOn(availableClipboard, 'writeText')
    .mockRejectedValue(new DOMException('Clipboard denied', 'NotAllowedError'))
  const clipboard = vi.spyOn(navigator, 'clipboard', 'get')
  const url = new URL('#/apps/tc-papers', location.origin + location.pathname).href
  for (const api of [undefined, availableClipboard]) {
    clipboard.mockReturnValue(api!)
    act(() => render(<LanguageContext.Provider value={language}><FeaturedApps /></LanguageContext.Provider>, container))
    const copy = container.querySelector<HTMLButtonElement>('.featured-app-copy')!
    copy.focus()
    await act(async () => copy.click())
    const input = copy.parentElement?.querySelector('input')
    expect(input?.labels?.[0].textContent).toBe(instruction)
    expect(input?.value).toBe(url)
    expect(input?.readOnly).toBe(true)
    expect(input?.tabIndex).toBe(0)
    input?.focus()
    expect(document.activeElement).toBe(input)
    expect(input?.selectionStart).toBe(0)
    expect(input?.selectionEnd).toBe(url.length)
    act(() => render(null, container))
  }
  expect(writeText).toHaveBeenCalledExactlyOnceWith(url)
})

it('confirms a successful sample link copy and clears the manual field', async () => {
  const container = host = document.body.appendChild(document.createElement('div'))
  const writeText = vi.spyOn(navigator.clipboard, 'writeText')
    .mockRejectedValueOnce(new DOMException('Clipboard denied', 'NotAllowedError'))
    .mockResolvedValueOnce(undefined)
  act(() => render(<LanguageContext.Provider value="en"><ToastProvider><FeaturedApps /></ToastProvider></LanguageContext.Provider>, container))
  const copy = container.querySelector<HTMLButtonElement>('.featured-app-copy')!
  await act(async () => copy.click())
  const url = container.querySelector('input')?.value
  expect(url).toBeTruthy()
  await act(async () => copy.click())
  expect(writeText).toHaveBeenLastCalledWith(url)
  expect(container.querySelector('input')).toBeNull()
  expect(container.querySelector('[role="status"]')?.textContent).toBe('Copied')
})

it.each([
  ['ja', 'TC Papers でサンプル論文を開く', 'サンプル論文で研究の問いを見つけ、図で根拠までたどってみましょう。'],
  ['en', 'Open sample in TC Papers', 'Find the research question in the sample paper and follow it through the diagram to the evidence.'],
  ['zh', '在 TC Papers 中打开示例论文', '在示例论文中找到研究问题，再沿着图示找到证据。'],
] as const)('shows the sample task next to the Garden launch link in %s', async (language, label, instruction) => {
  const { host, runtime } = await setup()
  act(() => render(<LanguageContext.Provider value={language}><GardenPage runtime={runtime} /></LanguageContext.Provider>, host))

  const link = host.querySelector('.featured-apps > li > a')!
  expect(link.textContent).toBe(label)
  expect(link.getAttribute('href')).toBe('https://tik-choco.github.io/tc-papers/')
  const description = link.nextElementSibling
  expect(description?.textContent).toBe(instruction)
  expect(link.getAttribute('aria-describedby')).toBe(description?.id)
})

it('renders the garden, activity-ordered members, six works and linked notices; expands the feed', async () => {
  const { runtime, host, reviewer } = await setup()
  act(() => render(<LanguageContext.Provider value="ja"><GardenPage runtime={runtime} /></LanguageContext.Provider>, host))
  expect(host.querySelector('.garden-hero h1')?.textContent).toBe('楽しさ紡ぐ霧幻庭園')
  expect(host.querySelector('.garden-hero a.button')?.getAttribute('href')).toBe('#/people')
  expect(host.querySelector('.garden-presence-chip')?.getAttribute('href')).toBe(`#/u/${reviewer.did}`)
  expect(host.querySelectorAll('.garden-member-row li')).toHaveLength(4)
  expect(host.querySelector('.garden-member-row .garden-member-name')?.textContent).toBe('楓')
  expect(host.querySelector('.garden-hero a[href^="http"]')).toBeNull()
  expect([...host.querySelectorAll('.garden-works .work-grid > li .card-title')].map(card => card.textContent))
    .toEqual(['art 6', 'tool 5', 'game 4', 'uncategorized 3', 'art 2', 'tool 1'])
  expect(host.querySelector('.garden-all-works')?.getAttribute('href')).toBe('#/works')
  expect(host.querySelector('.garden-news h2')?.textContent).toBe('庭園からのお便り')
  expect(host.querySelector('.garden-narration p')?.textContent).toBe('ようこそ！庭園をのぞいてみよう')
  expect(host.querySelectorAll('.garden-feed-item')).toHaveLength(5)
  const mine = host.querySelector('.garden-feed-item[data-mine="true"]')!
  expect(mine.textContent).toContain('楓さんから「My project」に感想が届きました')
  expect(mine.querySelector(`a[href="#/u/${reviewer.did}"]`)).not.toBeNull()
  expect(mine.querySelector(`a[href="#/p/${PROJECT_ID}"]`)?.textContent).toBe('My project')
  expect(mine.querySelector('time')?.textContent).toContain('秒前')
  const toggle = host.querySelector<HTMLButtonElement>('.garden-feed-toggle')!
  act(() => toggle.click())
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(host.querySelectorAll('.garden-feed-item')).toHaveLength(12)
  act(() => toggle.click())
  expect(host.querySelectorAll('.garden-feed-item')).toHaveLength(5)
})

it('keeps launch cards separate from the works list before and after catalog sync', async () => {
  const { host, runtime, catalog } = await setup(true)
  const projects = [...catalog.projects]
  catalog.projects.clear()
  const network = runtime.getNetwork()
  const getNetwork = vi.spyOn(runtime, 'getNetwork').mockReturnValue({ ...network, peers: 0 })
  const renderGarden = () => act(() => render(<LanguageContext.Provider value="en"><GardenPage runtime={runtime} /></LanguageContext.Provider>, host))
  const expectLaunchCards = () => {
    const section = host.querySelector('section.featured-app-section')!
    expect(document.getElementById(section.getAttribute('aria-labelledby')!)?.textContent).toBe('TC apps')
    const cards = [...section.querySelectorAll('.featured-apps > li')]
    expect(cards.length).toBeGreaterThan(0)
    for (const card of cards) {
      expect(card.querySelector('a')?.getAttribute('href')).toMatch(/^https?:\/\//)
    }
    expect(section.querySelector('.featured-apps a[href$="/tc-papers/"]')?.textContent).toBe('Open sample in TC Papers')
    expect(host.querySelector('.garden-works')?.textContent).not.toContain('TC Papers')
    expect(host.querySelector('.garden-works .featured-app-section')).toBeNull()
  }

  renderGarden()
  expect(host.querySelector('.garden-works .catalog-placeholder-grid')).not.toBeNull()
  expectLaunchCards()

  for (const [id, project] of projects) catalog.projects.set(id, project)
  getNetwork.mockReturnValue(network)
  renderGarden()
  expect(host.querySelector('.catalog-placeholder-grid')).toBeNull()
  expect(host.querySelectorAll('.garden-works .work-grid > li')).toHaveLength(6)
  expectLaunchCards()

  act(() => render(<LanguageContext.Provider value="en"><CatalogPage runtime={runtime} projects={catalog.projects}
    trackProject={runtime.trackProject} groupFor={runtime.groupFor} impressionsActive /></LanguageContext.Provider>, host))
  expect(host.querySelectorAll('.work-grid > li')).toHaveLength(projects.length)
  expect(host.querySelector('.featured-app-section')).toBeNull()
  expect(host.textContent).not.toContain('TC Papers')
})

it('reopens the last featured app after remounting with a localized link', async () => {
  const { host, runtime } = await setup()
  const mountGarden = (language: Language) =>
    act(() => render(<LanguageContext.Provider value={language}><GardenPage runtime={runtime} /></LanguageContext.Provider>, host))
  const taskLinks = () => host.querySelectorAll<HTMLAnchorElement>('.featured-app-tasks a')

  mountGarden('en')
  expect(taskLinks()).toHaveLength(1)
  const sample = host.querySelector<HTMLAnchorElement>('.featured-apps a')!
  const destination = sample.href
  const navigate = vi.fn((event: MouseEvent) => event.preventDefault())
  sample.addEventListener('click', navigate)
  act(() => sample.click())
  expect(navigate).toHaveBeenCalledOnce()

  for (const [language, name] of [
    ['ja', 'TC Papers をもう一度開く'],
    ['en', 'Reopen TC Papers'],
    ['zh', '重新打开 TC Papers'],
  ] as const) {
    act(() => render(null, host))
    mountGarden(language)
    expect(taskLinks()).toHaveLength(2)
    const reopen = taskLinks()[1]
    expect(reopen.textContent).toBe(name)
    expect(reopen.href).toBe(destination)
  }

  act(() => render(null, host))
  localStorage.setItem('gdm-world:last-featured-app:v1', 'removed-app')
  mountGarden('en')
  expect(taskLinks()).toHaveLength(1)
})

it('shares category filters between garden and catalog and keeps unclassified works in All', async () => {
  const { runtime, host, catalog } = await setup(true)
  const titles = () => [...host.querySelectorAll('.card-title')].map(card => card.textContent)
  const selectKind = (label: string) => act(() => [...host.querySelectorAll<HTMLButtonElement>('.kind-tabs button')].find(button => button.textContent === label)!.click())
  act(() => render(<LanguageContext.Provider value="en"><GardenPage runtime={runtime} /></LanguageContext.Provider>, host))
  expect(host.querySelectorAll('.garden-feed-item')).toHaveLength(3)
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
  expect(host.querySelector('.garden-feed')).toBeNull()
  expect(host.querySelector('.garden-feed-toggle')).toBeNull()
  expect(host.querySelector('.garden-works .empty-state')).not.toBeNull()
})

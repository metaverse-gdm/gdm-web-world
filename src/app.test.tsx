import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Scene } from 'three'
import { App } from './app'
import { createDidIdentity } from './crypto/didIdentity'
import { messages } from './i18n'
import { createLocalPreferences, emptyDraft } from './lib/localPreferences'
import { createRuntime } from './lib/runtime'
import type { Runtime } from './lib/runtime'
import type { NetworkView } from './lib/network'
import { createStatsStore } from './lib/statsStore'
import { ambientPointerQuery } from './components/CardAmbient'
import { MESSAGE_HOVER_MS } from './components/ProjectGrid'
import { MESSAGE_FADE_MS } from './components/FlowingReviews'
import { CENTER_IDLE_MS } from './lib/centeredCards'
import * as thumbnails from './lib/thumbnails'
import * as identity from './lib/identity'
import * as profileBackend from './lib/identity/gdmBackend'
import * as highlights from './lib/highlights'
import * as mistClient from './lib/mistClient'
import { feedbackHref, personHref, tagHref } from './hooks/useHashRoute'
import { projectGroup } from './lib/catalogStore'
import type { GroupView, ProjectReaction } from './lib/catalogStore'
import { LIMITS, makeWire } from './lib/wires'
import type { GroupRecord, ProjectRecord, ReviewRecord, Role } from './lib/wires'
import { reducedMotionQuery } from './styles/motion'
import { PROJECT_ID, upsert } from './test/fixtures'
import { sealedRef } from './test/vrm'
import { CONNECTION_GRACE_MS } from './components/ConnectionNotice'
import { CATALOG_GRACE_MS } from './components/EmptyCatalog'
import { homeStore } from './lib/launcher/homeStore'
import { feedbackReturn, rememberFeedbackReturn } from './lib/feedbackReturn'
import { confirmAdultAge, setAdultMode } from './lib/adultContent'

vi.mock('./lib/runtime', () => ({ createRuntime: vi.fn() }))
vi.mock('@tik-choco/mistvault/preact', () => ({ ScopeVaultPanel: () => null, VaultPanel: () => null }))
const { constructPlazaRenderer, renderPlaza, disposePlazaRenderer } = vi.hoisted(() => ({
  constructPlazaRenderer: vi.fn(), renderPlaza: vi.fn<(scene: Scene) => void>(), disposePlazaRenderer: vi.fn(),
}))
vi.mock('three', async importOriginal => ({
  ...await importOriginal<typeof import('three')>(),
  WebGLRenderer: class {
    constructor() { constructPlazaRenderer() }
    setPixelRatio() {}
    setSize() {}
    render = renderPlaza
    dispose = disposePlazaRenderer
    forceContextLoss() {}
  },
}))

const detailHash = `#/p/${PROJECT_ID}`
let host: HTMLDivElement
let project: ProjectRecord
let projects: ReadonlyMap<string, ProjectRecord>
let finePointer: boolean
const dialog = () => host.querySelector<HTMLDialogElement>('.project-dialog')!
const card = () => host.querySelector<HTMLAnchorElement>('.works-card[data-project] .card-title, .work-grid .card-title')!
const filters = () => host.querySelector<HTMLElement>('.works-search, .filters')!
const accountButton = () => host.querySelector<HTMLButtonElement>('.header-avatar')!
const accountMenu = () => host.querySelector<HTMLElement>('.header-menu')!
function openAccountMenu() {
  if (accountMenu().hidden) act(() => accountButton().click())
}

it('updates the document title on navigation and language changes', async () => {
  await setup()
  const navigate = (hash: string) => act(() => {
    history.replaceState(null, '', hash)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })

  expect(document.title).toBe('Works – GDM World')
  navigate(detailHash)
  expect(document.title).toBe('Train timetable – GDM World')
  navigate(personHref(project.fromId))
  expect(document.title).toBe('Team Sakura – GDM World')
  navigate(tagHref('Train Sim'))
  expect(document.title).toBe('Projects tagged “Train Sim” – GDM World')
  navigate('#/people')
  expect(document.title).toBe('People – GDM World')
  openAccountMenu()
  act(() => host.querySelector<HTMLButtonElement>('.site-header .language-switcher button[lang="ja"]')!.click())
  expect(document.title).toBe('仲間 – GDM World')
  navigate('#/settings')
  expect(document.title).toBe('設定 – GDM World')
})

beforeEach(async () => {
  finePointer = true
  const matchMedia = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation(query => {
    const media = matchMedia(query)
    if (query === reducedMotionQuery) vi.spyOn(media, 'matches', 'get').mockReturnValue(true)
    if (query === ambientPointerQuery) vi.spyOn(media, 'matches', 'get').mockImplementation(() => finePointer)
    return media
  })
  localStorage.setItem('gdm-world:language', 'en')
  history.replaceState(null, '', '#/works')
  host = document.body.appendChild(document.createElement('div'))
  project = await upsert(await createDidIdentity(), { title: 'Train timetable', thumbnailUrl: 'https://example.com/train.png' })
  projects = new Map([[PROJECT_ID, project]])
})

afterEach(() => {
  act(() => render(null, host))
  host.remove()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

async function setup(viewer: 'author' | 'admin' | 'member' | 'public' = 'public',
  groupsFor: (self: string) => Map<string, GroupView> = () => new Map(), avatarCid?: string,
  initialLinks?: Parameters<Runtime['saveProfile']>[0]['links'], vrmRef?: string,
  initialization?: Promise<void>) {
  const listeners = new Set<() => void>()
  const refresh = () => listeners.forEach(listener => listener())
  const deleteProject = vi.fn(async () => {
    projects = new Map()
    refresh()
  })
  const viewerIdentity = await createDidIdentity()
  const id = viewer === 'author' ? project.fromId : viewerIdentity.did
  const roles = new Map<string, Role>(viewer === 'public' ? [] : [[id, viewer === 'admin' ? 'admin' : 'member']])
  const sharedAvatars = vrmRef ? new Map([[id, { vrmRef }]]) : undefined
  const avatarBlocks = new Set<string>()
  const saveProject = vi.fn(async () => {
    projects = new Map([[PROJECT_ID, project]])
    refresh()
    return PROJECT_ID
  })
  const trackProject = vi.fn()
  const setPlaying = vi.fn()
  const getProjectStats = vi.fn(() => createStatsStore().summary(PROJECT_ID, project.fromId))
  let profileName = 'Team Sakura'
  let profileBio = 'We make **games**.'
  let profileLinks = initialLinks
  const saveProfile = vi.fn(async (fields: Parameters<Runtime['saveProfile']>[0]) => {
    if (fields.displayName !== undefined) profileName = fields.displayName
    if (fields.bio !== undefined) profileBio = fields.bio
    if (fields.imageCid !== undefined) avatarCid = fields.imageCid ?? undefined
    if (fields.links !== undefined) profileLinks = fields.links
    refresh()
  })
  const saveGroup = vi.fn(async (fields: Parameters<Runtime['saveGroup']>[0], groupId?: string) => {
    const group = groupId && groups.get(groupId)
    if (group) {
      groups.set(groupId, { ...group, record: { ...group.record, ...fields, avatarCid: fields.avatarCid } })
      refresh()
    }
    return GROUP_ID
  })
  const setGroupMembership = vi.fn(async () => {})
  const groups = groupsFor(id)
  const preferences = createLocalPreferences()
  const reactions = new Map<string, ProjectReaction[]>()
  const reviews = new Map<string, ReviewRecord[]>()
  const setReaction = vi.fn(async (projectId: string, emoji: string, active: boolean) => {
    const current = reactions.get(projectId) ?? []
    const previous = current.find(reaction => reaction.emoji === emoji)
    const next = { emoji, count: (previous?.count ?? 0) + Number(active) - Number(previous?.mine ?? false), mine: active }
    reactions.set(projectId, [...current.filter(reaction => reaction.emoji !== emoji), next].filter(reaction => reaction.count > 0).sort((a, b) => b.count - a.count))
    refresh()
  })
  const saveReview = vi.fn(async (projectId: string, text: string, reviewId?: string) => {
    const current = reviews.get(projectId) ?? []
    const previous = current.find(record => record.reviewId === reviewId)
    const next = await makeWire(viewerIdentity, { type: 'gdmw:review', projectId, reviewId: reviewId ?? crypto.randomUUID(), text,
      createdAt: previous?.createdAt ?? 20, updatedAt: (previous?.updatedAt ?? 19) + 1 })
    reviews.set(projectId, [next, ...current.filter(record => record.reviewId !== reviewId)])
    refresh()
  })
  const deleteReview = vi.fn(async (projectId: string, reviewId: string) => {
    reviews.set(projectId, (reviews.get(projectId) ?? []).filter(record => record.reviewId !== reviewId))
    refresh()
  })
  let network: NetworkView = { status: 'joined', peers: 0 }
  let pendingRequests: unknown[] = []
  let requested = false
  const runtime = {
    getRequests: () => pendingRequests,
    hasPendingApprovalRequest: () => requested,
    requestApproval: async () => { requested = true; refresh(); return true },
    identity: { did: id },
    getSelf: () => ({ id }),
    vrm: { own: () => undefined },
    getPresence: () => undefined,
    presence: { setPlaying, startDeveloping: vi.fn(() => () => {}) },
    getCatalog: () => ({ projects, roles, groups, reviews, sharedAvatars, avatarBlocks, approvedAt: new Map(), groupMemberships: new Map(), reactions: new Map(), statuses: new Map(), standins: new Map(), standinNotes: new Map(), profiles: new Map([[project.fromId, {
      displayName: profileName, bio: profileBio, avatarCid, links: profileLinks, updatedAt: 20,
    }]]) }),
    getProjectReactions: (projectId: string) => reactions.get(projectId) ?? [],
    setReaction,
    saveReview,
    deleteReview,
    groupFor: (record: ProjectRecord) => projectGroup({ groups }, record),
    setGroupMembership,
    getNetwork: () => network,
    scopeVault: { getView: () => ({ status: 'upToDate' }), subscribe: () => () => {} },
    displayNameFor: (did: string) => did === project.fromId ? profileName : undefined,
    saveProfile,
    saveGroup,
    subscribe(listener: () => void) {
      listeners.add(listener)
      const off = preferences.subscribe(listener)
      return () => { listeners.delete(listener); off() }
    },
    dispose: () => {},
    preferences,
    mcp: { get: () => ({ state: 'disabled', ready: false, busy: false, operationError: false }), getApproval: () => undefined, decide: vi.fn(), pair: vi.fn(), unpair: vi.fn() },
    deleteProject,
    saveProject,
    trackProject,
    getProjectStats,
  } as unknown as Runtime
  if (initialization) vi.mocked(createRuntime).mockImplementation(() => initialization.then(() => runtime))
  else vi.mocked(createRuntime).mockResolvedValue(runtime)
  await act(async () => render(<App />, host))
  return {
    id,
    roles,
    deleteProject,
    saveProject,
    preferences,
    saveProfile,
    saveGroup,
    setGroupMembership,
    trackProject,
    setPlaying,
    getProjectStats,
    setReaction,
    setReactions(next: ProjectReaction[]) {
      reactions.set(PROJECT_ID, next)
      act(() => refresh())
    },
    saveReview,
    deleteReview,
    setReviews(next: ReviewRecord[], id = PROJECT_ID) {
      reviews.set(id, next)
      act(() => refresh())
    },
    setRequests(next: unknown[]) {
      pendingRequests = next
      act(() => refresh())
    },
    setRequested(next: boolean) {
      requested = next
      act(() => refresh())
    },
    setNetwork(next: NetworkView) {
      network = next
      act(() => refresh())
    },
    setProjects(next: ReadonlyMap<string, ProjectRecord>) {
      projects = next
      act(() => refresh())
    },
  }
}

/** Report every card watched for impressions as visible for long enough. */
function observeImpressions() {
  const observers: { callback: IntersectionObserverCallback; targets: Set<Element> }[] = []
  vi.stubGlobal('IntersectionObserver', class {
    entry: (typeof observers)[number]
    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      this.entry = { callback, targets: new Set() }
      if (options?.threshold === 0.5) observers.push(this.entry)
    }
    observe(target: Element) { this.entry.targets.add(target) }
    unobserve(target: Element) { this.entry.targets.delete(target) }
    disconnect() { this.entry.targets.clear() }
    takeRecords() { return [] }
  })
  return () => {
    vi.useFakeTimers()
    try {
      act(() => {
        for (const { callback, targets } of observers) callback([...targets].map(target =>
          ({ target, isIntersecting: true, intersectionRatio: 1 }) as IntersectionObserverEntry), {} as IntersectionObserver)
        vi.advanceTimersByTime(1100)
      })
    } finally {
      vi.useRealTimers()
    }
  }
}

const detailActions = ['.detail-panel .actions a.primary', '.detail-panel .actions a.button:not(.primary)']

it('rewrites a visit to the old favorites address to HOME', async () => {
  await setup()
  act(() => {
    history.replaceState(null, '', '#/favorites')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  expect(location.hash).toBe('#/home')
  expect(document.title).toBe('HOME – GDM World')
  expect(host.querySelector('.home-page')).not.toBeNull()
})

it('still tracks impressions on the public catalog', async () => {
  const show = observeImpressions()
  const { trackProject } = await setup()
  show()
  expect(trackProject).toHaveBeenCalledWith(PROJECT_ID, 'impression')
})

it('opens HOME shortcuts and their details without tracking or presence', async () => {
  const show = observeImpressions()
  project = { ...project, gameUrl: 'https://example.com/game' }
  projects = new Map([[PROJECT_ID, project]])
  homeStore.add({ url: 'https://example.com/game', title: 'Saved title', workId: PROJECT_ID })
  history.replaceState(null, '', '#/home')
  const { trackProject, setPlaying } = await setup()

  expect(document.title).toBe('HOME – GDM World')
  expect(host.querySelector('.site-header, footer, .primary-nav--mobile')).toBeNull()
  expect(host.querySelector('h1.sr-only')?.textContent).toBe('HOME')
  expect(host.querySelector('.home-tile-title')?.textContent).toBe('Train timetable')
  show()
  host.addEventListener('click', event => event.preventDefault())
  act(() => host.querySelector<HTMLAnchorElement>('[data-item] .home-tile')!.click())
  act(() => host.querySelector<HTMLButtonElement>('.home-add-button')!.click())
  act(() => host.querySelector<HTMLButtonElement>('.home-arrange')!.click())
  act(() => host.querySelector<HTMLAnchorElement>('.home-detail-link')!.click())
  expect(dialog().open).toBe(true)
  expect(host.querySelector('.home-page')).not.toBeNull()
  for (const selector of detailActions) act(() => dialog().querySelector<HTMLAnchorElement>(selector)!.click())
  await act(async () => dialog().querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click())
  await vi.waitFor(() => expect(dialog()).toBeNull())
  expect(location.hash).toBe('#/home')
  expect(trackProject).not.toHaveBeenCalled()
  expect(setPlaying).not.toHaveBeenCalled()
})

it('navigates from Add to Works, adds a creator work and returns to a headerless HOME', async () => {
  project = { ...project, gameUrl: 'https://example.com/game' }
  projects = new Map([[PROJECT_ID, project]])
  history.replaceState(null, '', '#/home')
  await setup()
  act(() => host.querySelector<HTMLButtonElement>('.home-add-button')!.click())
  act(() => host.querySelector<HTMLAnchorElement>('.home-find')!.click())
  await vi.waitFor(() => expect(card()?.textContent).toBe('Train timetable'))
  for (const selector of ['.site-header', 'footer', '.primary-nav--mobile']) expect(host.querySelector(selector)).not.toBeNull()
  act(() => host.querySelector<HTMLButtonElement>('button[aria-label="Add to HOME: Train timetable"]')!.click())
  expect(homeStore.get().items).toMatchObject([{ workId: PROJECT_ID, url: 'https://example.com/game' }])
  act(() => card().click())
  expect(dialog().open).toBe(true)
  expect(dialog().querySelector('.author-link')?.getAttribute('href')).toMatch(/^#\/u\//)
  await act(async () => dialog().querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click())
  await vi.waitFor(() => expect(dialog()).toBeNull())
  expect(location.hash).toBe('#/works')
  act(() => host.querySelector<HTMLAnchorElement>('a[href="#/home"]')!.click())
  await vi.waitFor(() => expect(host.querySelector('.home-tile-title')?.textContent).toBe('Train timetable'))
  expect(host.querySelector('.site-header, footer, .primary-nav--mobile')).toBeNull()
})

it('saves a work without an external URL and opens its detail page privately from HOME', async () => {
  project = { ...project, kind: 'art', url: undefined, gameUrl: undefined }
  projects = new Map([[PROJECT_ID, project]])
  const { trackProject } = await setup()
  act(() => host.querySelector<HTMLButtonElement>('.works-filters .kind-tabs button:last-child')!.click())
  expect(host.querySelectorAll('.works-card')).toHaveLength(1)
  act(() => host.querySelector<HTMLButtonElement>('.works-card .home-toggle')!.click())
  act(() => host.querySelector<HTMLAnchorElement>('a[href="#/home"]')!.click())
  await vi.waitFor(() => expect(host.querySelector('[data-item] a')?.getAttribute('href')).toBe(detailHash))
  act(() => host.querySelector<HTMLAnchorElement>('[data-item] a')!.click())
  expect(dialog().open).toBe(true)
  expect(trackProject).not.toHaveBeenCalled()
})

it('shows a usable HOME while the runtime is still starting and keeps it when it arrives', async () => {
  homeStore.add({ url: 'https://example.com/saved', title: 'Saved' })
  history.replaceState(null, '', '#/home')
  let finish!: () => void
  const initialization = new Promise<void>(resolve => { finish = resolve })
  await setup('public', undefined, undefined, undefined, undefined, initialization)

  expect(host.querySelector('.loading')).toBeNull()
  expect(host.querySelector<HTMLAnchorElement>('[data-item] .home-tile')?.getAttribute('href')).toBe('https://example.com/saved')
  act(() => host.querySelector<HTMLButtonElement>('.home-add-button')!.click())
  const input = host.querySelector<HTMLInputElement>('.home-add input[name="address"]')!
  act(() => {
    input.value = 'half-typed'
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    finish()
    await initialization
  })
  expect(host.querySelector('.home-add input[name="address"]')).toBe(input)
  expect(input.value).toBe('half-typed')
})

it('shows HOME when the runtime cannot start', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(createRuntime).mockRejectedValue(new Error('offline'))
  homeStore.add({ url: 'https://example.com/saved', title: 'Saved' })
  history.replaceState(null, '', '#/home')
  await act(async () => render(<App />, host))

  expect(host.querySelector('.home-tile-title')?.textContent).toBe('Saved')
  expect(host.querySelector('.home-add-button')).not.toBeNull()
})

it('moves old favorites onto HOME: addresses at once, catalog works when the catalog arrives', async () => {
  project = { ...project, gameUrl: 'https://example.com/game' }
  projects = new Map([[PROJECT_ID, project]])
  createLocalPreferences().addFavorites(['url:tik-choco.github.io/tc-chat', PROJECT_ID])
  const stored = localStorage.getItem('gdm-world:favorites:v1')
  history.replaceState(null, '', '#/favorites')
  let finish!: () => void
  const initialization = new Promise<void>(resolve => { finish = resolve })
  await setup('public', undefined, undefined, undefined, undefined, initialization)
  const tiles = () => [...host.querySelectorAll('.home-tile-title')].map(element => element.textContent)

  expect(location.hash).toBe('#/home')
  expect(tiles()).toEqual(['TC Chat'])
  act(() => host.querySelector<HTMLButtonElement>('.home-add-button')!.click())
  expect(host.querySelector('.home-favorites-pending')?.textContent)
    .toBe('Favorites that move to HOME once the works list loads: 1')
  await act(async () => {
    finish()
    await initialization
  })
  expect(tiles()).toEqual(['TC Chat', 'Train timetable'])
  expect([...host.querySelectorAll('[data-item] .home-tile')].at(-1)?.getAttribute('href')).toBe('https://example.com/game')
  expect(host.querySelector('.home-favorites-pending')).toBeNull()
  expect(localStorage.getItem('gdm-world:favorites:v1')).toBe(stored)
})

it('moves favorite works and follows their address without HOME being open', async () => {
  project = { ...project, gameUrl: 'https://example.com/game' }
  projects = new Map([[PROJECT_ID, project]])
  createLocalPreferences().addFavorites([PROJECT_ID])
  const { setProjects } = await setup()
  expect(homeStore.get().items).toMatchObject([{ workId: PROJECT_ID, url: 'https://example.com/game' }])
  setProjects(new Map([[PROJECT_ID, { ...project, gameUrl: 'https://example.com/moved' }]]))
  expect(homeStore.get().items).toMatchObject([{ workId: PROJECT_ID, url: 'https://example.com/moved' }])
})

function press(target: HTMLElement) {
  target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
}

it.each([
  ['ja', 'GDM Worldでは、ゲームやツール、アプリを見つけられます。', '作品を探す'],
  ['en', 'Discover games, tools, and apps on GDM World.', 'Explore works'],
  ['zh', '在 GDM World 发现游戏、工具和应用。', '探索作品'],
])('introduces the catalog on the %s home view while initialization is pending', async (language, description, label) => {
  localStorage.clear()
  sessionStorage.clear()
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue([language])
  history.replaceState(null, '', '#/')
  let finishInitialization!: () => void
  const initialization = new Promise<void>(resolve => { finishInitialization = resolve })
  await setup('public', undefined, undefined, undefined, undefined, initialization)

  expect(host.querySelector('.loading-intro p')?.textContent).toBe(description)
  const link = host.querySelector<HTMLAnchorElement>('main a[href="#/works"]')!
  expect(link.textContent).toBe(label)
  expect(link.tabIndex).toBe(0)
  link.focus()
  expect(document.activeElement).toBe(link)
  expect(location.hash).toBe('#/')
  expect(host.querySelector('.featured-app-section, main a[href*="/tc-"]')).toBeNull()
  expect(host.querySelector('.loading .sr-only[role="status"]')).not.toBeNull()
  expect(host.querySelectorAll('.catalog-placeholder-grid .work-card')).toHaveLength(6)
  expect(host.querySelector('.garden-hero')).toBeNull()

  await act(async () => {
    finishInitialization()
    await initialization
  })
  expect(host.querySelector('.featured-app-section, main a[href*="/tc-"]')).toBeNull()
  expect(host.querySelector('.garden-hero-copy a[href="#/works"]')?.textContent).toBe(label)
  expect(card().textContent).toBe('Train timetable')
  expect(host.querySelector('.loading')).toBeNull()
})

it.each([
  ['ja', '参加・見学の方法', 'ゲーム開発集会（VRChat）'],
  ['en', 'How to join or watch', 'Game Development Meetup (VRChat)'],
  ['zh', '参加或旁听的方法', '游戏开发集会（VRChat）'],
] as const)('links to the VRChat meetup steps from Garden, Works and the footer in %s, but not HOME', async (language, label, footer) => {
  localStorage.setItem('gdm-world:language', language)
  history.replaceState(null, '', '#/')
  await setup()
  const navigate = (hash: string) => act(() => {
    history.replaceState(null, '', hash)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  const joinUrl = 'https://gdm.tik-choco.com/#join'

  for (const hash of ['#/', '#/works']) {
    navigate(hash)
    for (const [area, text] of [['main', label], ['footer', footer]]) {
      const links = host.querySelectorAll<HTMLAnchorElement>(`${area} a[href="${joinUrl}"]`)
      expect(links).toHaveLength(1)
      expect(links[0].textContent).toBe(text + messages[language].opensInNewTab)
      expect(links[0].target).toBe('_blank')
      expect(links[0].rel).toBe('noopener noreferrer')
    }
  }
  navigate('#/people')
  expect(host.querySelectorAll(`a[href="${joinUrl}"]`)).toHaveLength(1)
  navigate('#/home')
  expect(host.querySelector(`a[href="${joinUrl}"]`)).toBeNull()
})

it('hides the developers page unless VITE_DEVELOPERS_PAGE is on', async () => {
  history.replaceState(null, '', '#/developers')
  await setup()

  expect(host.querySelector('a[href="#/developers"]')).toBeNull()
  expect(host.querySelector('main')?.textContent).not.toContain('What you can do with mistseed')
})

it('opens the developers page from the Garden footer and keeps the guide off Garden and HOME', async () => {
  vi.stubEnv('VITE_DEVELOPERS_PAGE', 'on')
  history.replaceState(null, '', '#/')
  await setup()

  const link = host.querySelector<HTMLAnchorElement>('footer .footer-links a[href="#/developers"]')!
  expect(link.textContent).toBe('For developers')
  expect(link.parentElement?.nextElementSibling?.querySelector('a')?.textContent).toContain('GitHub')
  expect(host.querySelectorAll('a[href="#/developers"]')).toHaveLength(1)
  expect(host.querySelector('main')?.textContent).not.toContain('What you can do with mistseed')

  act(() => {
    history.replaceState(null, '', link.hash)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  expect(host.querySelector('main h1')?.textContent).toBe('For developers')
  expect(document.title).toBe('For developers – GDM World')

  act(() => {
    history.replaceState(null, '', '#/home')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  expect(host.querySelector('main')?.textContent).not.toContain('What you can do with mistseed')
})

it('renders the developers page while the runtime is still starting', async () => {
  vi.stubEnv('VITE_DEVELOPERS_PAGE', 'on')
  history.replaceState(null, '', '#/developers')
  vi.mocked(createRuntime).mockImplementationOnce(() => new Promise(() => {}))
  await act(async () => render(<App />, host))

  expect(host.querySelector('main h1')?.textContent).toBe('For developers')
  expect(host.querySelector('main .loading')).toBeNull()
})

it.each(['#/apps/tc-papers', '#garden-tc-apps'])('opens the plain Garden from the retired link %s', async hash => {
  const lastAppKey = 'gdm-world:last-featured-app:v1'
  localStorage.setItem(lastAppKey, 'tc-papers')
  history.replaceState(null, '', hash)
  await setup()

  expect(document.title).toBe('Garden – GDM World')
  expect(host.querySelector('.garden-hero-copy a[href="#/works"]')?.textContent).toBe('Explore works')
  expect(card().textContent).toBe('Train timetable')
  expect(host.querySelector('.featured-app-section, main a[href*="/tc-"]')).toBeNull()
  expect(localStorage.getItem(lastAppKey)).toBe('tc-papers')
})

it('shows TC apps in Works before and after initialization', async () => {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en'])
  history.replaceState(null, '', '#/works')
  let finishInitialization!: () => void
  const initialization = new Promise<void>(resolve => { finishInitialization = resolve })
  await setup('public', undefined, undefined, undefined, undefined, initialization)

  expect(host.querySelector('.works-card a[href*="/tc-chat"]')?.textContent).toBe('TC Chat')
  await act(async () => {
    finishInitialization()
    await initialization
  })
  expect(host.querySelector('.works-card a[href*="/tc-chat"]')?.textContent).toBe('TC Chat')
  expect(card().textContent).toBe('Train timetable')
})

it('offers catalog retry when the Garden catalog stalls', async () => {
  projects = new Map()
  await setup()
  vi.useFakeTimers()
  try {
    act(() => {
      history.replaceState(null, '', '#/')
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    act(() => { vi.advanceTimersByTime(CATALOG_GRACE_MS) })
    const recovery = host.querySelector('.garden-works .catalog-recovery')
    expect(recovery?.querySelector('button')?.textContent).toBe('Retry')
    expect(recovery?.querySelector('a')).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

it('replaces the Garden placeholders when works arrive from the catalog', async () => {
  history.replaceState(null, '', '#/')
  projects = new Map()
  const { setProjects } = await setup()

  const placeholders = host.querySelector('.garden-works .catalog-placeholder-grid')
  expect(placeholders?.getAttribute('aria-hidden')).toBe('true')
  expect(placeholders?.querySelectorAll('.work-card')).toHaveLength(6)
  expect(host.querySelector('.garden-works .catalog-loading [role="status"]')?.textContent).toContain('loading the catalog')

  setProjects(new Map([[PROJECT_ID, project]]))
  expect(host.querySelector('.catalog-placeholder-grid')).toBeNull()
  expect(card().textContent).toBe('Train timetable')
})

it('renders static placeholders when reduced motion is preferred', async () => {
  history.replaceState(null, '', '#/')
  projects = new Map()
  await setup()

  const placeholders = host.querySelector('.catalog-placeholder-grid')
  expect(placeholders).not.toBeNull()
  expect(placeholders?.classList.contains('catalog-placeholder-grid--animated')).toBe(false)
})

it('shows saved works and a syncing status before peers connect', async () => {
  history.replaceState(null, '', '#/')
  const { setNetwork } = await setup()

  expect(card().textContent).toBe('Train timetable')
  expect(host.querySelector('main .muted [role="status"]')?.textContent).toBe('Syncing catalog…')
  expect(host.querySelector('.loading')).toBeNull()
  const hint = host.querySelector<HTMLButtonElement>('main button[aria-label="About catalog sync"]')!
  expect(hint.getAttribute('aria-expanded')).toBe('false')
  act(() => hint.focus())
  expect(hint.getAttribute('aria-expanded')).toBe('true')
  expect(document.getElementById(hint.getAttribute('aria-describedby')!)?.textContent)
    .toContain('directly from other connected users')

  setNetwork({ status: 'joined', peers: 1 })
  expect(host.querySelector('main .muted [role="status"]')).toBeNull()
  expect(card().textContent).toBe('Train timetable')
})

it('marks unconfirmed feedback in the navigation of every page until it is confirmed in the garden', async () => {
  const { roles, setReviews } = await setup('author')
  const marks = () => [...host.querySelectorAll('.primary-nav a[href="#/"]')].map(link => [!!link.querySelector('.nav-dot'), link.textContent])
  expect(marks()).toEqual([[false, 'Garden'], [false, 'Garden']])
  const reviewer = await createDidIdentity()
  roles.set(reviewer.did, 'member')
  setReviews([await makeWire(reviewer, { type: 'gdmw:review', projectId: PROJECT_ID, reviewId: crypto.randomUUID(), text: 'Loved it', createdAt: 30, updatedAt: 30 })])
  expect(marks()).toEqual([[true, 'Garden · 1 unread review or reaction'], [true, 'Garden · 1 unread review or reaction']])
  act(() => host.querySelector<HTMLAnchorElement>('.site-header .primary-nav a[href="#/"]')!.click())
  await vi.waitFor(() => expect(host.querySelector('.garden-unread')?.textContent).toContain('Loved it'))
  act(() => host.querySelector<HTMLButtonElement>('.garden-unread button')!.click())
  expect(host.querySelector('.garden-unread')).toBeNull()
  expect(marks()).toEqual([[false, 'Garden'], [false, 'Garden']])
})

it('navigates between the garden, works, people and the existing groups directory', async () => {
  history.replaceState(null, '', '#/')
  await setup('author')
  const nav = () => host.querySelector('.site-header .primary-nav')!
  expect(host.querySelector('.garden-hero h1')?.textContent).toBe('Misty Garden')
  expect(nav().querySelector('[aria-current="page"]')?.textContent).toBe('Garden')
  const opener = card()
  act(() => opener.click())
  expect(dialog().open).toBe(true)
  expect(card()).toBe(opener)
  act(() => dialog().querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click())
  await vi.waitFor(() => expect(dialog()).toBeNull())
  expect(location.hash).toBe('#/')
  expect(card()).toBe(opener)
  act(() => host.querySelector<HTMLAnchorElement>('.garden-hero-copy a[href="#/works"]')!.click())
  await vi.waitFor(() => expect(filters()).toBeTruthy())
  expect(host.querySelector('.garden-hero')).toBeNull()
  expect(nav().querySelector('[aria-current="page"]')?.textContent).toBe('Works')
  act(() => nav().querySelector<HTMLAnchorElement>('a[href="#/people"]')!.click())
  await vi.waitFor(() => expect(host.querySelector('.people-grid .garden-member-name')?.textContent).toBe('Team Sakura'))
  expect(host.querySelector('.garden-member-bio')?.textContent).toBe('We make **games**.')
  expect(nav().querySelector('[aria-current="page"]')?.textContent).toBe('People')
  const switcher = host.querySelector('.directory-switcher')!
  const heading = switcher.previousElementSibling!
  expect(heading.querySelector('.garden-section-heading')?.hasAttribute('inert')).toBe(false)
  expect(heading.querySelector('.row-between')?.hasAttribute('inert')).toBe(true)
  act(() => switcher.querySelector<HTMLAnchorElement>('a[href="#/groups"]')!.click())
  await vi.waitFor(() => expect(host.querySelector('.groups-page')).toBeTruthy())
  expect(host.querySelector('.directory-switcher')).toBe(switcher)
  expect(switcher.previousElementSibling).toBe(heading)
  expect(heading.querySelector('.garden-section-heading')?.hasAttribute('inert')).toBe(true)
  expect(heading.querySelector('.row-between')?.hasAttribute('inert')).toBe(false)
  expect(switcher.querySelector('[aria-current="page"]')?.getAttribute('href')).toBe('#/groups')
  act(() => switcher.querySelector<HTMLAnchorElement>('a[href="#/people"]')!.click())
  await vi.waitFor(() => expect(switcher.querySelector('[aria-current="page"]')?.getAttribute('href')).toBe('#/people'))
  expect(host.querySelector('.directory-switcher')).toBe(switcher)
})

it('consolidates account actions with a profile link, invitation badge and keyboard/outside dismissal', async () => {
  await setup('admin', self => circle([self]))
  const trigger = accountButton()
  const menu = accountMenu()
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(trigger.getAttribute('aria-controls')).toBe(menu.id)
  expect(trigger.querySelector('.avatar svg')).not.toBeNull()
  expect(trigger.querySelector('.nav-dot')).not.toBeNull()
  expect(menu.hidden).toBe(true)
  expect(host.querySelector('.app-controls > a[href="#/new"]')).not.toBeNull()
  expect(host.querySelector('a[href="#/favorites"]')).toBeNull()
  openAccountMenu()
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  expect(menu.hidden).toBe(false)
  expect(document.activeElement).toBe(menu.querySelector('.header-profile-link'))
  expect(menu.querySelector('a[href="#/admin"]')).not.toBeNull()
  expect(menu.querySelector('a[href="#/groups"] .nav-dot')).not.toBeNull()
  expect(menu.querySelector('.identity')?.getAttribute('aria-label')).toMatch(/^Copy DID did:key:/)
  act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(menu.hidden).toBe(true)
  expect(document.activeElement).toBe(trigger)
  openAccountMenu()
  act(() => host.querySelector<HTMLElement>('main')!.click())
  expect(menu.hidden).toBe(true)
  expect(document.activeElement).toBe(trigger)
  openAccountMenu()
  act(() => card().focus())
  expect(menu.hidden).toBe(true)
  openAccountMenu()
  await act(async () => menu.querySelector<HTMLAnchorElement>('a[href="#/settings"]')!.click())
  await vi.waitFor(() => expect(host.querySelector('.developer-settings')).not.toBeNull())
  expect(menu.hidden).toBe(true)
})

it('keeps profile and post permissions unchanged for a visitor without a profile', async () => {
  await setup()
  expect(accountButton().querySelector('.avatar svg')).not.toBeNull()
  expect(host.querySelector('.site-header a[href="#/new"]')).toBeNull()
  openAccountMenu()
  expect(accountMenu().querySelector('a[href="#/admin"]')).toBeNull()
  expect(accountMenu().querySelector('.identity')).not.toBeNull()
  const hint = accountMenu().querySelector<HTMLButtonElement>('button[aria-label="About DIDs"]')!
  expect(hint.getAttribute('aria-expanded')).toBe('false')
  act(() => hint.focus())
  expect(hint.getAttribute('aria-expanded')).toBe('true')
  expect(document.getElementById(hint.getAttribute('aria-describedby')!)?.textContent)
    .toContain('share it with an administrator')
  expect(accountMenu().querySelector('.header-status')).toBeNull()
})

it('opens Advanced and moves to the mistl pairing form from Settings', async () => {
  history.replaceState(null, '', '#/settings')
  await setup()
  const shortcut = host.querySelector<HTMLButtonElement>('button[aria-controls="mistl-pairing"]')!
  const pairing = host.querySelector<HTMLElement>('#mistl-pairing')!
  const advanced = pairing.closest('details')!
  const heading = pairing.querySelector('h2')!
  const scrollIntoView = vi.spyOn(heading, 'scrollIntoView')
  expect(shortcut.textContent).toBe('Pair with mistl')
  expect(shortcut.closest('details')).toBeNull()
  expect(advanced.querySelector('summary')?.textContent).toBe('Advanced')
  expect(advanced.open).toBe(false)

  act(() => shortcut.click())

  expect(advanced.open).toBe(true)
  expect(document.activeElement).toBe(heading)
  expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
  expect(pairing.querySelector('input')).not.toBeNull()
  expect(location.hash).toBe('#/settings')
})

it('opens the status editor from the account menu for approved members and returns focus on Escape', async () => {
  await setup('author')
  openAccountMenu()
  const row = accountMenu().querySelector<HTMLButtonElement>('.header-menu-profile .header-status')!
  expect(row.textContent).toBe('Set a status')
  act(() => row.click())
  expect(accountMenu().hidden).toBe(true)
  const editor = host.querySelector<HTMLDialogElement>('dialog.status-dialog')!
  expect(editor.open).toBe(true)
  act(() => { editor.dispatchEvent(new Event('cancel', { cancelable: true })) })
  expect(host.querySelector('dialog.status-dialog')).toBeNull()
  expect(document.activeElement).toBe(accountButton())
})

it('opens a legacy home search hash in the works catalog', async () => {
  history.replaceState(null, '', '#/?q=missing')
  await setup()
  expect(filters().querySelector('input')?.value).toBe('missing')
  expect(card()).toBeNull()
  expect(host.querySelector('.garden-hero')).toBeNull()
})

// Reduced motion (forced in this file) shows one caption at a time, each for at
// least 4.2 s, and the shuffled bag visits every item within two captions.
function captionsSeen(item: HTMLElement) {
  const seen = new Set<string>()
  for (let i = 0; i < 64; i++) {
    act(() => { vi.advanceTimersByTime(250) })
    const caption = item.querySelector('.review-caption')
    if (caption) seen.add(`${caption.getAttribute('data-kind')}:${caption.textContent}`)
  }
  return seen
}

it('keeps Works search visible, focuses it with slash and clears a query', async () => {
  await setup()
  const input = filters().querySelector<HTMLInputElement>('input[type="search"]')!
  expect(host.querySelector('.filter-toggle, .filter-reveal')).toBeNull()
  expect(input.placeholder).toBe('Search works and apps')
  act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true })) })
  expect(document.activeElement).toBe(input)
  act(() => { input.value = 'Train'; input.dispatchEvent(new InputEvent('input', { bubbles: true })) })
  expect(host.querySelectorAll('.works-card')).toHaveLength(1)
  expect(card().textContent).toBe('Train timetable')
  act(() => host.querySelector<HTMLButtonElement>('.search-clear')!.click())
  expect(input.value).toBe('')
  expect(host.querySelectorAll('.works-card').length).toBeGreaterThan(1)
})

it('saves a work with the one HOME action on cards and detail, and shows read-only public reactions', async () => {
  history.replaceState(null, '', '#/')
  project = { ...project, gameUrl: 'https://example.com/game' }
  projects = new Map([[PROJECT_ID, project]])
  const { setReactions } = await setup()
  setReactions([{ emoji: '👍', count: 3, mine: false }])
  const chip = host.querySelector<HTMLButtonElement>('.reaction-chip')!
  expect(chip.disabled).toBe(true)
  expect(chip.textContent).toBe('👍3')
  expect(host.querySelector('.reaction-add')).toBeNull()
  expect(host.querySelector('.reaction-favorite')).toBeNull()
  const add = host.querySelector<HTMLButtonElement>('button[aria-label="Add to HOME: Train timetable"]')!
  act(() => add.click())
  expect(add.getAttribute('aria-pressed')).toBe('true')
  act(() => host.querySelector<HTMLAnchorElement>('a[href="#/home"]')!.click())
  await vi.waitFor(() => expect(host.querySelector('.home-tile-title')?.textContent).toBe('Train timetable'))
  act(() => host.querySelector<HTMLButtonElement>('.home-add-button')!.click())
  act(() => host.querySelector<HTMLButtonElement>('.home-arrange')!.click())
  act(() => host.querySelector<HTMLAnchorElement>('.home-detail-link')!.click())
  expect(dialog().querySelector('button[aria-label="Remove from HOME: Train timetable"]')).not.toBeNull()
  expect(dialog().querySelector('.reaction-favorite')).toBeNull()
  expect(dialog().querySelector('.review-composer')).toBeNull()
})

it('adds a member reaction using the picker, persists recents and toggles it in detail', async () => {
  history.replaceState(null, '', '#/')
  const { setReaction } = await setup('member')
  const add = host.querySelector<HTMLButtonElement>('.reaction-add')!
  act(() => add.click())
  const picker = () => document.querySelector<HTMLElement>('.emoji-picker')!
  expect(picker().querySelectorAll('.emoji-option')).toHaveLength(42)
  await act(async () => picker().querySelector<HTMLButtonElement>('button[aria-label="👍"]')!.click())
  expect(setReaction).toHaveBeenLastCalledWith(PROJECT_ID, '👍', true)
  const chip = host.querySelector<HTMLButtonElement>('.reaction-chip')!
  expect(chip.getAttribute('aria-pressed')).toBe('true')
  expect(chip.textContent).toBe('👍')
  expect(chip.getAttribute('aria-label')).toContain('👍 1 ·')
  expect(document.activeElement).toBe(add)
  expect(createLocalPreferences().getRecentEmojis()).toEqual(['👍'])
  act(() => card().click())
  const detailChip = dialog().querySelector<HTMLButtonElement>('.reaction-chip')!
  expect(detailChip.textContent).toBe('👍')
  expect(detailChip.getAttribute('aria-label')).toContain('👍 1 ·')
  await act(async () => detailChip.click())
  expect(setReaction).toHaveBeenLastCalledWith(PROJECT_ID, '👍', false)
  expect(host.querySelector('.reaction-chip')).toBeNull()
  const detailAdd = dialog().querySelector<HTMLButtonElement>('.reaction-add')!
  act(() => detailAdd.click())
  expect(dialog().contains(picker())).toBe(true)
  expect(picker().querySelector('.emoji-picker-grid')?.textContent).toBe('👍')
  act(() => { picker().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
  expect(picker()).toBeNull()
  expect(document.activeElement).toBe(detailAdd)
  expect(dialog().open).toBe(true)
  act(() => detailAdd.click())
  const custom = picker().querySelector<HTMLInputElement>('input')!
  const submit = picker().querySelector<HTMLButtonElement>('button[type="submit"]')!
  act(() => { custom.value = '👍👍'; custom.dispatchEvent(new InputEvent('input', { bubbles: true })) })
  expect(submit.disabled).toBe(true)
  act(() => { custom.value = '🇯🇵'; custom.dispatchEvent(new InputEvent('input', { bubbles: true })) })
  expect(submit.disabled).toBe(false)
  await act(async () => submit.click())
  expect(setReaction).toHaveBeenLastCalledWith(PROJECT_ID, '🇯🇵', true)
  expect(createLocalPreferences().getRecentEmojis()).toEqual(['🇯🇵', '👍'])
})

it('offers three reactions with their meaning, records only the emoji and shows the meaning in detail', async () => {
  localStorage.setItem('gdm-world:language', 'ja')
  history.replaceState(null, '', '#/')
  const { setReaction } = await setup('member')
  const picker = () => document.querySelector<HTMLElement>('.emoji-picker')!
  const choices = () => [...picker().querySelectorAll<HTMLButtonElement>('.emoji-picker-meanings button')]
  const labels = ['🔁 また遊びたい', '🤯 発想がすごい', '🛠️ 自分も作りたくなった']
  for (const [index, emoji] of ['🔁', '🤯', '🛠️'].entries()) {
    act(() => host.querySelector<HTMLButtonElement>('.reaction-add')!.click())
    expect(choices().map(choice => choice.textContent)).toEqual(labels)
    expect(picker().querySelector('.emoji-picker-recent')).toBeNull()
    await act(async () => choices()[index].click())
    expect(setReaction).toHaveBeenLastCalledWith(PROJECT_ID, emoji, true)
  }
  const cardChips = [...host.querySelectorAll('.reaction-chip')]
  expect(cardChips.map(chip => chip.textContent)).toEqual(['🔁', '🤯', '🛠️'])
  expect(cardChips[0].getAttribute('aria-label')).toContain('また遊びたい')
  act(() => card().click())
  expect([...dialog().querySelectorAll('.reaction-chip')].map(chip => chip.textContent))
    .toEqual(['🔁また遊びたい', '🤯発想がすごい', '🛠️自分も作りたくなった'])
})

it('shows only the top three reactions on cards, hides zero counts and labels single reactions in detail', async () => {
  history.replaceState(null, '', '#/')
  const { setReactions } = await setup('member')
  setReactions(['👍', '❤️', '😂', '🔥', '😎'].map((emoji, index) => ({ emoji, count: 4 - index, mine: false })))
  expect([...host.querySelectorAll('.reaction-chip')].map(chip => chip.textContent)).toEqual(['👍4', '❤️3', '😂2'])
  act(() => card().click())
  const chips = [...dialog().querySelectorAll('.reaction-chip')]
  expect(chips.map(chip => chip.textContent)).toEqual(['👍4', '❤️3', '😂2', '🔥'])
  expect(chips[3].getAttribute('aria-label')).toContain('🔥 1 ·')
})

it('shows the reaction just sent on a card even when three others are more popular', async () => {
  history.replaceState(null, '', '#/')
  const { setReactions } = await setup('member')
  const popular = ['👍', '❤️', '😂'].map((emoji, index) => ({ emoji, count: 9 - index, mine: false }))
  const own = ['🔥', '😎', '🎉'].map(emoji => ({ emoji, count: 2, mine: true }))
  setReactions([...popular, ...own])
  const chips = () => [...host.querySelectorAll('.reaction-chip')].map(chip => chip.textContent)
  expect(chips()).toEqual(['🔥2', '😎2', '🎉2'])
  setReactions(popular)
  for (const [emoji, expected] of [['🔥', ['👍9', '❤️8', '🔥']], ['😎', ['👍9', '🔥', '😎']], ['🎉', ['🔥', '😎', '🎉']], ['👏', ['🔥', '😎', '👏']]] as const) {
    act(() => host.querySelector<HTMLButtonElement>('.reaction-add')!.click())
    await act(async () => document.querySelector<HTMLButtonElement>(`.emoji-picker button[aria-label="${emoji}"]`)!.click())
    expect(chips()).toEqual(expected)
  }
})

it('optimistically updates reaction chips and rolls back on failure', async () => {
  history.replaceState(null, '', '#/')
  const { setReaction, setReactions } = await setup('member')
  setReactions([{ emoji: '🔥', count: 2, mine: false }])
  let fail!: (reason: Error) => void
  setReaction.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject }))
  const chip = host.querySelector<HTMLButtonElement>('.reaction-chip')!
  act(() => chip.click())
  expect(chip.textContent).toBe('🔥3')
  expect(chip.getAttribute('aria-pressed')).toBe('true')
  await act(async () => fail(new Error('Failed')))
  expect(chip.textContent).toBe('🔥2')
  expect(chip.getAttribute('aria-pressed')).toBe('false')
})

it('lets a member write from the feedback entrance without recording a view or sending by itself', async () => {
  projects = new Map([[PROJECT_ID, { ...project, reviewQuestion: 'Was it fun?', bgmUrl: 'https://example.com/bgm.mp3' }]])
  history.replaceState(null, '', feedbackHref(PROJECT_ID))
  const reportVisible = observeImpressions()
  const { trackProject, setPlaying, saveReview, preferences } = await setup('member')
  expect(dialog()).toBeNull()
  expect(document.title).toBe('Send feedback to the author · Train timetable – GDM World')
  expect(host.querySelector('main h1')?.textContent).toBe('Train timetable')
  expect(host.querySelector('.review-question')?.textContent).toContain('Was it fun?')
  expect(host.querySelector('.feedback-notice')).toBeNull()
  const input = host.querySelector<HTMLTextAreaElement>('.review-composer textarea')!
  expect(input.value).toBe('')
  act(() => { input.value = 'Loved it'; input.dispatchEvent(new InputEvent('input', { bubbles: true })) })
  reportVisible()
  expect(saveReview).not.toHaveBeenCalled()
  await act(async () => host.querySelector<HTMLButtonElement>('.review-send')!.click())
  expect(saveReview).toHaveBeenCalledExactlyOnceWith(PROJECT_ID, 'Loved it', undefined)
  await vi.waitFor(() => expect(host.querySelector('.review-text')?.textContent).toBe('Loved it'))
  expect(trackProject).not.toHaveBeenCalled()
  expect(setPlaying).not.toHaveBeenCalled()
  expect(preferences.getRecentProjects()).toEqual([])
})

it.each([detailHash, feedbackHref(PROJECT_ID)])('leads from a message sent at %s to the feedback form of a new work', async entrance => {
  const nextId = crypto.randomUUID()
  const next = await upsert(await createDidIdentity(), { projectId: nextId, title: 'Fresh work', createdAt: Date.now(), updatedAt: Date.now() })
  projects = new Map([[PROJECT_ID, project], [nextId, next]])
  history.replaceState(null, '', entrance)
  const { saveReview, setNetwork } = await setup('member')
  setNetwork({ status: 'joined', peers: 1, caughtUp: true })
  const input = () => host.querySelector<HTMLTextAreaElement>('.review-composer textarea')!
  const send = async () => {
    act(() => { input().value = 'Loved it'; input().dispatchEvent(new InputEvent('input', { bubbles: true })) })
    await act(async () => host.querySelector<HTMLButtonElement>('.review-send')!.click())
  }
  expect(host.querySelector('.next-feedback')).toBeNull()
  await send()
  await vi.waitFor(() => expect(host.querySelector('.next-feedback a')?.textContent).toBe('Fresh work'))
  await act(async () => {
    host.querySelector<HTMLAnchorElement>('.next-feedback a')!.click()
    await vi.waitFor(() => expect(location.hash).toBe(feedbackHref(nextId)))
  })
  await vi.waitFor(() => expect(host.querySelector('main h1')?.textContent).toBe('Fresh work'))
  await vi.waitFor(() => expect(dialog()).toBeNull())
  expect(host.querySelector('.next-feedback')).toBeNull()
  expect(input().value).toBe('')
  await send()
  await vi.waitFor(() => expect(host.querySelector('.review-text')?.textContent).toBe('Loved it'))
  expect(saveReview).toHaveBeenLastCalledWith(nextId, 'Loved it', undefined)
  expect(host.querySelector('.next-feedback')).toBeNull()
})

it('tells an unapproved visitor why they cannot write and links to the author profile', async () => {
  history.replaceState(null, '', feedbackHref(PROJECT_ID))
  const { trackProject, setPlaying, setReviews } = await setup('public', undefined, undefined, [{ url: 'https://example.com/sakura', label: 'Sakura' }])
  const notice = () => host.querySelector('.project-reviews .feedback-notice')!
  expect(notice().textContent).toContain('Only members approved by an administrator')
  expect(notice().querySelector('.author-link')?.getAttribute('href')).toBe(personHref(project.fromId))
  expect(notice().querySelector('a[href="https://example.com/sakura"]')?.textContent).toBe('Sakura')
  expect(host.querySelector('.review-composer')).toBeNull()
  setReviews([await makeWire(await createDidIdentity(), { type: 'gdmw:review', projectId: PROJECT_ID, reviewId: crypto.randomUUID(), text: 'Nice', createdAt: 1, updatedAt: 1 })])
  expect(notice()).not.toBeNull()
  expect(host.querySelector('.review-text')?.textContent).toBe('Nice')
  expect(trackProject).not.toHaveBeenCalled()
  expect(setPlaying).not.toHaveBeenCalled()
})

it.each((['ja', 'en', 'zh'] as const).flatMap(language => (['detail', 'feedback'] as const).map(entrance => ({ language, entrance }))))(
  'shows the way to membership in $language on the $entrance entrance for each approval state, with or without messages', async ({ language, entrance }) => {
    localStorage.setItem('gdm-world:language', language)
    history.replaceState(null, '', entrance === 'detail' ? detailHash : feedbackHref(PROJECT_ID))
    const { id, roles, setRequested, setReviews, setReactions, saveReview, setReaction } = await setup()
    const t = messages[language]
    const review = await makeWire(await createDidIdentity(), { type: 'gdmw:review', projectId: PROJECT_ID, reviewId: crypto.randomUUID(), text: 'Nice', createdAt: 1, updatedAt: 1 })
    const notice = () => host.querySelector('.project-reviews .feedback-notice')
    const joinLink = () => notice()?.querySelector('a[href="#/new"]')
    const reason = entrance === 'detail' ? t.feedback.approvalNeeded : t.feedback.memberOnly
    setReactions([{ emoji: '👍', count: 1, mine: false }])

    for (const reviews of [[], [review]]) {
      roles.clear()
      setRequested(false)
      setReviews(reviews)
      expect(host.querySelectorAll('.review-text')).toHaveLength(reviews.length)
      expect(notice()?.textContent).toContain(reason)
      expect(notice()?.textContent).toContain(t.feedback.afterApproval)
      expect(joinLink()?.textContent).toBe(t.feedback.howToJoin)
      expect(notice()?.querySelector('[role="status"], [data-tooltip], .info-hint')).toBeNull()
      expect(host.querySelector('.review-composer, .reaction-add')).toBeNull()
      if (entrance === 'detail') {
        expect(host.querySelector<HTMLButtonElement>('.project-dialog .reaction-chip')?.disabled).toBe(true)
        expect(notice()?.querySelector('.author-link')).toBeNull()
      }

      setRequested(true)
      expect(notice()?.textContent).toContain(reason)
      expect(notice()?.querySelector('[role="status"]')?.textContent).toBe(t.requestPending)
      expect(notice()?.textContent).toContain(t.feedback.afterApproval)
      expect(joinLink()).toBeNull()
      expect(host.querySelector('.review-composer, .reaction-add')).toBeNull()

      roles.set(id, 'member')
      setRequested(false)
      expect(notice()).toBeNull()
      expect(host.querySelector('.review-composer')).not.toBeNull()
    }
    expect(saveReview).not.toHaveBeenCalled()
    expect(setReaction).not.toHaveBeenCalled()
  })

it('opens the request page from the work detail', async () => {
  history.replaceState(null, '', detailHash)
  await setup()
  await visit(dialog().querySelector('.feedback-notice a.button')!.getAttribute('href')!)
  await vi.waitFor(() => expect(dialog()).toBeNull())
  expect(host.querySelector('.join-guide')).not.toBeNull()
})

const returnGuide = () => host.querySelector<HTMLElement>('.feedback-return')
const returnLink = () => returnGuide()?.querySelector('a')
async function follow(link: HTMLAnchorElement) {
  const keepPage = (event: Event) => event.preventDefault()
  host.addEventListener('click', keepPage)
  act(() => link.click())
  host.removeEventListener('click', keepPage)
  await visit(link.getAttribute('href')!)
}

it.each((['ja', 'en', 'zh'] as const).flatMap(language => [
  { language, entrance: 'detail', link: '.feedback-notice a.button' },
  { language, entrance: 'feedback', link: '.feedback-notice a.button' },
  { language, entrance: 'feedback', link: '.footer-links a[href="#/new"]' },
]))('leads from the $entrance link through $link and approval back to the message form in $language', async ({ language, entrance, link }) => {
  localStorage.setItem('gdm-world:language', language)
  history.replaceState(null, '', entrance === 'detail' ? detailHash : feedbackHref(PROJECT_ID))
  const { id, roles, setRequested } = await setup()
  const t = messages[language]
  await follow(host.querySelector<HTMLAnchorElement>(link)!)
  await vi.waitFor(() => expect(dialog()).toBeNull())
  expect(returnGuide()).toBeNull()
  host.querySelector<HTMLInputElement>('main form input[name="name"]')!.value = 'Dummy'
  await act(async () => { host.querySelector('main form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
  await vi.waitFor(() => expect(host.querySelector('main')?.textContent).toContain(t.requestPending))
  expect(returnGuide()).toBeNull()

  roles.set(id, 'member')
  const scrollTo = vi.spyOn(window, 'scrollTo')
  setRequested(false)
  expect(host.querySelector('.project-form')).not.toBeNull()
  expect(returnGuide()?.textContent).toContain(t.feedbackReturn.title)
  expect(returnGuide()?.textContent).toContain('Train timetable')
  expect(scrollTo).toHaveBeenCalledWith(0, 0)

  // It is still there on other pages, until the work is reached.
  await visit('#/works')
  expect(returnLink()?.textContent).toBe(t.feedbackReturn.open)
  await follow(returnLink()!)
  expect(location.hash).toBe(feedbackHref(PROJECT_ID))
  expect(host.querySelector('.review-composer')).not.toBeNull()
  expect(returnGuide()).toBeNull()
  await vi.waitFor(() => expect(feedbackReturn()).toBeUndefined())
  await visit('#/works')
  expect(returnGuide()).toBeNull()
})

it('guides back after a reload, only once the work can be read', async () => {
  rememberFeedbackReturn(PROJECT_ID)
  projects = new Map()
  const { setProjects } = await setup('member')
  expect(returnGuide()).toBeNull()
  expect(feedbackReturn()).toBe(PROJECT_ID)
  setProjects(new Map([[PROJECT_ID, project]]))
  expect(returnLink()?.getAttribute('href')).toBe(feedbackHref(PROJECT_ID))
  setProjects(new Map())
  expect(returnGuide()).toBeNull()
})

it('does not guide to adult works the viewer keeps hidden', async () => {
  rememberFeedbackReturn(PROJECT_ID)
  projects = new Map([[PROJECT_ID, { ...project, contentRating: 'adult' }]])
  await setup('member')
  expect(returnGuide()).toBeNull()
  act(() => confirmAdultAge('blur'))
  expect(returnGuide()).not.toBeNull()
  act(() => setAdultMode('hide'))
  expect(returnGuide()).toBeNull()
})

it('drops the guidance when dismissed and never shows it without a remembered work', async () => {
  rememberFeedbackReturn(PROJECT_ID)
  await setup('member')
  act(() => returnGuide()!.querySelector('button')!.click())
  expect(returnGuide()).toBeNull()
  expect(feedbackReturn()).toBeUndefined()
  await visit('#/people')
  expect(returnGuide()).toBeNull()
})

it('does not remember a work when the request page is opened from elsewhere', async () => {
  const { id, roles, setRequested } = await setup()
  await follow(host.querySelector<HTMLAnchorElement>('.footer-links a[href="#/new"]')!)
  roles.set(id, 'member')
  setRequested(false)
  expect(host.querySelector('.project-form')).not.toBeNull()
  expect(returnGuide()).toBeNull()
})

it('waits for the work on the feedback entrance, then offers a way on', async () => {
  projects = new Map()
  history.replaceState(null, '', feedbackHref(PROJECT_ID))
  vi.useFakeTimers()
  try {
    const { setProjects } = await setup()
    expect(host.querySelector('.empty-state [role="status"]')).not.toBeNull()
    expect(host.querySelector('.catalog-recovery')).toBeNull()
    act(() => { vi.advanceTimersByTime(CATALOG_GRACE_MS) })
    expect(host.querySelector('.catalog-recovery a')?.getAttribute('href')).toBe('#/works')
    setProjects(new Map([[PROJECT_ID, project]]))
    expect(host.querySelector('main h1')?.textContent).toBe('Train timetable')
  } finally { vi.useRealTimers() }
})

it('composes, edits and deletes a member message as plain text in the detail dialog', async () => {
  const reviewQuestion = 'What worked about <b>the art</b>?'
  projects = new Map([[PROJECT_ID, { ...project, reviewQuestion }]])
  const { saveReview, deleteReview } = await setup('member')
  act(() => card().click())
  const section = dialog().querySelector('.project-reviews')!
  const question = section.querySelector('.review-question')!
  const input = () => section.querySelector<HTMLTextAreaElement>('.review-composer textarea')!
  const enter = (field: HTMLTextAreaElement, value: string) => {
    act(() => { field.value = value; field.dispatchEvent(new InputEvent('input', { bubbles: true })) })
  }
  const send = () => section.querySelector<HTMLButtonElement>('.review-composer button[type="submit"]')!
  const key = (options: KeyboardEventInit = {}, field = input()) => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...options })
    field.dispatchEvent(event)
    return event
  }
  expect(section.querySelector('h2.sr-only')?.textContent).toBe('Messages')
  expect(question.querySelector('small')?.textContent).toBe('Question from the author')
  expect(question.textContent).toContain(reviewQuestion)
  expect(question.querySelector('b')).toBeNull()
  expect(question.nextElementSibling).toBe(input().closest('form'))
  expect(input().getAttribute('aria-describedby')).toBe(question.id)
  expect(section.querySelector('h2:not(.sr-only), .review-list, .review-length, .muted')).toBeNull()
  expect(section.textContent).not.toContain('No reviews yet')
  expect(input().getAttribute('rows')).toBe('1')
  expect(input().placeholder).toBe('Leave a message')
  expect(send().getAttribute('aria-label')).toBe('Send')
  expect(send().getAttribute('data-tooltip')).toBe('Send')
  expect(send().textContent).toBe('')
  expect(send().disabled).toBe(true)
  enter(input(), '   ')
  expect(send().disabled).toBe(true)
  enter(input(), 'a'.repeat(239))
  expect(section.querySelector('.review-length')).toBeNull()
  enter(input(), 'a'.repeat(240))
  expect(section.querySelector('.review-length [aria-hidden="true"]')?.textContent).toBe('40')
  expect(input().getAttribute('aria-describedby')?.split(' ')).toEqual([question.id, section.querySelector('.review-length')?.id])
  expect(section.querySelector('.review-length')?.getAttribute('data-warning')).toBe('false')
  enter(input(), 'a'.repeat(268))
  expect(section.querySelector('.review-length [aria-hidden="true"]')?.textContent).toBe('12')
  expect(section.querySelector('.review-length')?.getAttribute('data-warning')).toBe('true')
  enter(input(), 'a'.repeat(280))
  expect(section.querySelector('.review-length [aria-hidden="true"]')?.textContent).toBe('0')
  enter(input(), '<b>Great art!</b>')
  expect(section.querySelector('.review-length')).toBeNull()
  act(() => { expect(key({ shiftKey: true }).defaultPrevented).toBe(false) })
  enter(input(), '<b>Great art!</b>\nThanks!')
  act(() => { expect(key({ isComposing: true }).defaultPrevented).toBe(false) })
  act(() => { input().dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); expect(key().defaultPrevented).toBe(false) })
  expect(saveReview).not.toHaveBeenCalled()
  act(() => { input().dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })) })
  await act(async () => { expect(key().defaultPrevented).toBe(true) })
  await vi.waitFor(() => expect(section.querySelector('.review-text')?.textContent).toBe('<b>Great art!</b>\nThanks!'))
  expect(section.querySelector('.review-text b')).toBeNull()
  expect(section.querySelector('.review-meta a')?.getAttribute('href')).toMatch(/^#\/u\//)
  expect(section.querySelector('.review-meta time')?.getAttribute('datetime')).toBe('1970-01-01')
  expect(saveReview).toHaveBeenCalledWith(PROJECT_ID, '<b>Great art!</b>\nThanks!', undefined)
  act(() => section.querySelector<HTMLButtonElement>('button[aria-label="Edit message"]')!.click())
  expect(document.activeElement).toBe(section.querySelector('.review-item textarea'))
  enter(section.querySelector<HTMLTextAreaElement>('.review-item textarea')!, 'Even better')
  await act(async () => { expect(key({}, section.querySelector<HTMLTextAreaElement>('.review-item textarea')!).defaultPrevented).toBe(true) })
  await vi.waitFor(() => expect(section.querySelector('.review-text')?.textContent).toBe('Even better'))
  expect(document.activeElement).toBe(section.querySelector('button[aria-label="Edit message"]'))
  act(() => section.querySelector<HTMLButtonElement>('button[aria-label="Delete message"]')!.click())
  await act(async () => section.querySelector<HTMLButtonElement>('.confirm-dialog button[value="confirm"]')!.click())
  expect(deleteReview).toHaveBeenCalledOnce()
  expect(section.querySelector('.review-text')).toBeNull()
  expect(section.querySelector('.review-list')).toBeNull()
})

it('lets touch users enter newlines and send messages with the icon button', async () => {
  finePointer = false
  const { saveReview } = await setup('member')
  act(() => card().click())
  const input = dialog().querySelector<HTMLTextAreaElement>('.review-composer textarea')!
  expect(dialog().querySelector('.review-question')).toBeNull()
  act(() => { input.value = 'Hello'; input.dispatchEvent(new InputEvent('input', { bubbles: true })) })
  const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
  act(() => { input.dispatchEvent(enter) })
  expect(enter.defaultPrevented).toBe(false)
  expect(saveReview).not.toHaveBeenCalled()
  act(() => { input.value = 'Hello\nWorld'; input.dispatchEvent(new InputEvent('input', { bubbles: true })) })
  await act(async () => dialog().querySelector<HTMLButtonElement>('.review-send')!.click())
  expect(saveReview).toHaveBeenCalledExactlyOnceWith(PROJECT_ID, 'Hello\nWorld', undefined)
})

it('shows the author question to public visitors with or without existing messages', async () => {
  const reviewQuestion = 'What worked?'
  projects = new Map([[PROJECT_ID, { ...project, reviewQuestion }]])
  const { setReviews } = await setup()
  act(() => card().click())
  expect(dialog().querySelector('.review-question')?.textContent).toContain(reviewQuestion)
  expect(dialog().querySelector('.review-list')).toBeNull()
  const review = await makeWire(await createDidIdentity(), { type: 'gdmw:review', projectId: PROJECT_ID, reviewId: crypto.randomUUID(), text: 'Nice!', createdAt: 20, updatedAt: 20 })
  setReviews([review])
  const section = dialog().querySelector('.project-reviews')!
  expect(section.querySelector('h2.sr-only')?.textContent).toBe('Messages')
  const question = section.querySelector('.review-question')!
  expect(question.textContent).toContain(reviewQuestion)
  expect(question.nextElementSibling).toBe(section.querySelector('.feedback-notice'))
  expect(section.querySelector('.feedback-notice')!.nextElementSibling).toBe(section.querySelector('.review-list'))
  expect(section.querySelector('.review-text')?.textContent).toBe('Nice!')
  expect(section.querySelector('.review-composer, .review-controls, .info-hint, h2:not(.sr-only)')).toBeNull()
})

it.each(['detail', 'feedback'] as const)('says how to answer the author question and who can see it on the %s entrance', async entrance => {
  const asked = { ...project, reviewQuestion: 'What worked?' }
  projects = new Map([[PROJECT_ID, asked]])
  history.replaceState(null, '', entrance === 'detail' ? detailHash : feedbackHref(PROJECT_ID))
  const { roles, setProjects, setReviews, saveReview } = await setup('member')
  const hint = () => host.querySelector('.project-reviews .review-answer-hint')?.textContent
  const input = () => host.querySelector<HTMLTextAreaElement>('.review-composer textarea')
  const show = (fields: Partial<ProjectRecord>) => setProjects(new Map([[PROJECT_ID, { ...asked, ...fields }]]))
  const howTo = 'send a message from the box below'
  const everyone = 'anyone can see them, including people who are not approved'

  expect(hint()).toContain(howTo)
  expect(hint()).toContain(everyone)
  expect(document.getElementById(input()!.getAttribute('aria-describedby')!)?.textContent).toContain(hint())
  show({ visibility: 'members' })
  expect(hint()).toContain('all approved members can see them')
  expect(hint()).not.toContain('anyone')
  show({ visibility: 'group', groupId: GROUP_ID })
  expect(hint()).toContain('everyone in the group this work is shared with can see them')
  expect(hint()).not.toContain('anyone')

  show({ reviewQuestion: undefined })
  expect(hint()).toBeUndefined()
  expect(input()).not.toBeNull()
  show({})
  setReviews([await makeWire(await createDidIdentity(), { type: 'gdmw:review', projectId: PROJECT_ID, reviewId: crypto.randomUUID(), text: 'Nice', createdAt: 1, updatedAt: 1 })])
  expect(hint()).toContain(howTo)
  expect(host.querySelector('.review-text')?.textContent).toBe('Nice')

  roles.clear()
  show({})
  expect(input()).toBeNull()
  expect(hint()).toContain('Only members approved by an administrator can answer')
  expect(hint()).toContain(everyone)
  expect(hint()).not.toContain(howTo)
  setReviews([])
  expect(hint()).toContain('Only members approved by an administrator can answer')
  expect(saveReview).not.toHaveBeenCalled()
})

it('shows one caption inside the hovered thumbnail after intent and clears it on leave', async () => {
  history.replaceState(null, '', '#/')
  const other = { ...project, projectId: crypto.randomUUID(), title: 'Other game' }
  projects = new Map([[PROJECT_ID, project], [other.projectId, other]])
  const { setReviews } = await setup()
  const author = await createDidIdentity()
  const review = await makeWire(author, { type: 'gdmw:review', projectId: PROJECT_ID, reviewId: crypto.randomUUID(),
    text: 'Wonderful art!', createdAt: 20, updatedAt: 20 })
  setReviews([review, ...[2, 3, 4].map(n => ({ ...review, reviewId: crypto.randomUUID(), text: `Review ${n}` }))])
  setReviews([{ ...review, projectId: other.projectId, text: 'Other review' }], other.projectId)
  const item = host.querySelector<HTMLElement>(`[data-project="${PROJECT_ID}"]`)!
  const neighbor = host.querySelector<HTMLElement>(`[data-project="${other.projectId}"]`)!
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(.99)
  try {
    act(() => { item.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' })) })
    expect(host.querySelector('.review-ticker')).toBeNull()
    act(() => { vi.advanceTimersByTime(MESSAGE_HOVER_MS) })
    expect(host.querySelector('.review-ticker')).toBeNull()
    act(() => { vi.advanceTimersByTime(600) })
    const layer = item.querySelector('.work-visual > .review-ticker[data-active="true"]')!
    expect(layer.querySelectorAll('.review-caption')).toHaveLength(1)
    expect(layer.textContent).toBe(review.text)
    expect(neighbor.querySelector('.review-ticker')).toBeNull()
    expect(item.querySelector('.card-ambient[data-source]')).toBeNull()
    act(() => {
      item.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }))
      neighbor.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }))
    })
    expect(layer.getAttribute('data-active')).toBe('false')
    act(() => { vi.advanceTimersByTime(MESSAGE_HOVER_MS) })
    act(() => { vi.advanceTimersByTime(600) })
    expect(neighbor.querySelector('.review-ticker[data-active="true"]')?.textContent).toBe('Other review')
    act(() => { vi.advanceTimersByTime(MESSAGE_FADE_MS) })
    expect(item.querySelector('.review-ticker')).toBeNull()
    act(() => { neighbor.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' })) })
    act(() => { vi.advanceTimersByTime(MESSAGE_FADE_MS) })
    expect(host.querySelector('.review-ticker')).toBeNull()
    act(() => item.querySelector<HTMLAnchorElement>('.card-title')!.focus())
    act(() => { vi.advanceTimersByTime(600) })
    expect(item.querySelector('.review-ticker[data-active="true"]')).not.toBeNull()
    act(() => host.querySelector('main')!.focus())
    act(() => { vi.advanceTimersByTime(MESSAGE_FADE_MS) })
    expect(host.querySelector('.review-ticker')).toBeNull()
  } finally { vi.useRealTimers() }
})

it('extracts highlights lazily, caches them, and flows them alongside live messages', async () => {
  history.replaceState(null, '', '#/')
  project = { ...project, summary: 'Explore a mysterious world.', description: '' }
  projects = new Map([[PROJECT_ID, project]])
  const extract = vi.spyOn(highlights, 'projectHighlights')
  const { setReviews } = await setup()
  const review = await makeWire(await createDidIdentity(), { type: 'gdmw:review', projectId: PROJECT_ID,
    reviewId: crypto.randomUUID(), text: 'Wonderful art!', createdAt: 20, updatedAt: 20 })
  const item = host.querySelector<HTMLElement>(`[data-project="${PROJECT_ID}"]`)!
  const caption = () => item.querySelector('.review-caption')
  const enter = () => act(() => { item.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' })) })
  const leave = () => act(() => { item.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' })) })
  const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
  vi.useFakeTimers()
  try {
    expect(extract).not.toHaveBeenCalled()
    enter()
    advance(MESSAGE_HOVER_MS - 1)
    expect(extract).not.toHaveBeenCalled()
    advance(1)
    advance(600)
    expect(caption()?.textContent).toBe('Explore a mysterious world')
    expect(caption()?.getAttribute('data-kind')).toBe('highlight')
    expect(extract).toHaveBeenCalledOnce()
    leave()
    advance(MESSAGE_FADE_MS)
    enter()
    advance(MESSAGE_HOVER_MS)
    advance(600)
    expect(caption()?.getAttribute('data-kind')).toBe('highlight')
    expect(extract).toHaveBeenCalledOnce()
    setReviews([review])
    expect(caption()).toBeNull()
    expect(captionsSeen(item)).toEqual(new Set([`message:${review.text}`, 'highlight:Explore a mysterious world']))
    setReviews([])
    advance(600)
    expect(caption()?.textContent).toBe('Explore a mysterious world')
    expect(caption()?.getAttribute('data-kind')).toBe('highlight')
    expect(extract).toHaveBeenCalledOnce()
  } finally { vi.useRealTimers() }
})

it('flows live messages with author highlights and skips extraction when they exist', async () => {
  history.replaceState(null, '', '#/')
  project = { ...project, summary: 'Automatic description.', highlights: ['魔法を作る'] }
  projects = new Map([[PROJECT_ID, project]])
  const extract = vi.spyOn(highlights, 'projectHighlights')
  const { setReviews } = await setup()
  const review = await makeWire(await createDidIdentity(), { type: 'gdmw:review', projectId: PROJECT_ID,
    reviewId: crypto.randomUUID(), text: 'Wonderful art!', createdAt: 20, updatedAt: 20 })
  setReviews([review])
  const item = host.querySelector<HTMLElement>(`[data-project="${PROJECT_ID}"]`)!
  vi.useFakeTimers()
  try {
    act(() => { item.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' })) })
    act(() => { vi.advanceTimersByTime(MESSAGE_HOVER_MS) })
    expect(captionsSeen(item)).toEqual(new Set([`message:${review.text}`, 'highlight:魔法を作る']))
    setReviews([])
    act(() => { vi.advanceTimersByTime(600) })
    expect(item.querySelector('.review-caption')?.textContent).toBe('魔法を作る')
    expect(extract).not.toHaveBeenCalled()
  } finally { vi.useRealTimers() }
})

it('plays detail BGM only, shares the sound toggle with the modal, and pulses only on the first successful playback', async () => {
  vi.stubGlobal('AudioContext', undefined)
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  project = { ...project, bgmUrl: 'https://example.com/song.mp3' }
  projects = new Map([[PROJECT_ID, project]])
  await setup()
  openAccountMenu()
  const headerToggle = () => accountMenu().querySelector<HTMLButtonElement>('.sound-toggle')!
  const modalToggle = () => dialog().querySelector<HTMLButtonElement>('.sound-toggle')!
  expect(headerToggle().getAttribute('aria-label')).toBe('Turn sound off')
  expect(play).not.toHaveBeenCalled()
  act(() => headerToggle().click())
  act(() => accountButton().click())
  expect(createLocalPreferences().get().soundEnabled?.value).toBe(false)
  await act(async () => card().click())
  expect(play).not.toHaveBeenCalled()
  expect(modalToggle().getAttribute('aria-label')).toBe('Turn sound on')
  expect(headerToggle().dataset.pulse).toBe('false')
  vi.useFakeTimers()
  try {
    await act(async () => { modalToggle().click(); await vi.advanceTimersByTimeAsync(0) })
    expect(play).toHaveBeenCalledOnce()
    expect(headerToggle().dataset.pulse).toBe('true')
    expect(accountButton().dataset.pulse).toBe('true')
    expect(modalToggle().dataset.pulse).toBe('true')
    expect(createLocalPreferences().get().bgmHintShown?.value).toBe(true)
    act(() => { vi.advanceTimersByTime(2000) })
    expect(headerToggle().dataset.pulse).toBe('false')
    await act(async () => { modalToggle().click(); await vi.advanceTimersByTimeAsync(0) })
    expect(headerToggle().getAttribute('aria-label')).toBe('Turn sound on')
    await act(async () => { modalToggle().click(); await vi.advanceTimersByTimeAsync(0) })
    expect(play).toHaveBeenCalledTimes(2)
    expect(headerToggle().dataset.pulse).toBe('false')
    expect(createLocalPreferences().get().soundEnabled?.value).toBe(true)
    const pauses = pause.mock.calls.length
    act(() => { location.hash = '#/works'; window.dispatchEvent(new HashChangeEvent('hashchange')) })
    act(() => { vi.advanceTimersByTime(399) })
    expect(pause).toHaveBeenCalledTimes(pauses)
    act(() => { vi.advanceTimersByTime(1) })
    expect(pause).toHaveBeenCalledTimes(pauses + 1)
  } finally { vi.useRealTimers() }
})

it('applies the ambient size preference to the grid and saves the developer select choice', async () => {
  history.replaceState(null, '', '#/')
  const { preferences } = await setup()
  const grid = () => host.querySelector('.work-grid')!
  expect(grid().getAttribute('data-ambient-size')).toBe('wide')
  act(() => preferences.setAmbientSize('compact'))
  expect(grid().getAttribute('data-ambient-size')).toBe('compact')
  openAccountMenu()
  act(() => host.querySelector<HTMLAnchorElement>('a[href="#/settings"]')!.click())
  await vi.waitFor(() => expect(host.querySelector('.developer-settings')).not.toBeNull())
  const developer = host.querySelector<HTMLDetailsElement>('.developer-settings')!
  const trigger = developer.querySelector<HTMLButtonElement>('[role="combobox"]')!
  expect(trigger.textContent).toBe('Compact')
  act(() => { developer.open = true; trigger.click() })
  const list = document.getElementById(trigger.getAttribute('aria-controls')!)!
  act(() => (Array.from(list.querySelectorAll<HTMLElement>('[role="option"]')).find(option => option.textContent === 'Extra wide')!).click())
  expect(trigger.textContent).toBe('Extra wide')
  expect(createLocalPreferences().get().ambientSize?.value).toBe('extra-wide')
  act(() => host.querySelector<HTMLAnchorElement>('a[href="#/"]')!.click())
  await vi.waitFor(() => expect(grid()?.getAttribute('data-ambient-size')).toBe('extra-wide'))
})

it('autoplays messages or highlights only on the centered thumbnail after scroll idle and pauses for a project dialog', async () => {
  history.replaceState(null, '', '#/')
  finePointer = false
  // Both records have the same timestamp; make the ID tie-break deterministic.
  const other = { ...project, projectId: 'f90b17ef-7ad2-43e4-b374-351e89cc5c44', title: 'Other game', summary: 'Explore the forest.', description: '' }
  projects = new Map([[PROJECT_ID, project], [other.projectId, other]])
  const author = await createDidIdentity()
  const review = await makeWire(author, { type: 'gdmw:review', projectId: PROJECT_ID, reviewId: crypto.randomUUID(),
    text: 'Wonderful art!', createdAt: 20, updatedAt: 20 })
  let update: IntersectionObserverCallback | undefined
  const watched: Element[] = []
  vi.stubGlobal('IntersectionObserver', class {
    private centered: boolean
    constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
      this.centered = Array.isArray(options.threshold)
      if (this.centered) update = callback
    }
    observe(target: Element) { if (this.centered) watched.push(target) }
    unobserve() {}
    disconnect() {}
    takeRecords() { return [] }
  })
  vi.useFakeTimers()
  try {
    const { setReviews } = await setup()
    setReviews([review])
    // Math.random at .99 leaves the bag in source order, so the message (listed first) leads.
    vi.spyOn(Math, 'random').mockReturnValue(.99)
    const items = [...host.querySelectorAll<HTMLElement>('.work-grid > li')]
    const visuals = items.map(item => item.querySelector<HTMLElement>('.work-visual')!)
    expect(watched).toEqual(visuals)
    const middle = window.innerHeight / 2
    const rects = visuals.map((visual, index) => vi.spyOn(visual, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, middle - 50 + index * 120, 100, 100)))
    const selection = () => host.querySelector('[data-ambient-active="true"]')
    const ticker = () => host.querySelector('.review-ticker[data-active="true"]')
    act(() => update!(visuals.map(target => ({ target, isIntersecting: true, intersectionRatio: 1,
      boundingClientRect: new DOMRect(), intersectionRect: new DOMRect(), rootBounds: null, time: 0 })), {} as IntersectionObserver))
    act(() => { vi.advanceTimersByTime(CENTER_IDLE_MS - 1) })
    expect(selection()).toBeNull()
    act(() => { vi.advanceTimersByTime(1) })
    expect(selection()).toBe(items[0])
    act(() => { vi.advanceTimersByTime(600) })
    expect(ticker()?.textContent).toBe('Wonderful art!')
    expect(ticker()?.querySelector('.review-caption')?.getAttribute('data-kind')).toBe('message')
    rects[0].mockReturnValue(new DOMRect(0, middle - 170, 100, 100))
    rects[1].mockReturnValue(new DOMRect(0, middle - 50, 100, 100))
    act(() => { window.dispatchEvent(new Event('scroll')) })
    expect(selection()).toBeNull()
    expect(ticker()).toBeNull()
    act(() => { vi.advanceTimersByTime(CENTER_IDLE_MS) })
    expect(selection()).toBe(items[1])
    act(() => { vi.advanceTimersByTime(600) })
    expect(ticker()?.textContent).toBe('Explore the forest')
    expect(ticker()?.querySelector('.review-caption')?.getAttribute('data-kind')).toBe('highlight')
    act(() => items[1].querySelector<HTMLAnchorElement>('.card-title')!.click())
    expect(dialog()).not.toBeNull()
    expect(selection()).toBeNull()
    act(() => { vi.advanceTimersByTime(800) })
    expect(ticker()).toBeNull()
  } finally {
    act(() => render(null, host))
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

it('hides connection status by default and toggles it immediately from developer options across reloads', async () => {
  const status = () => host.querySelector('.site-header .network')
  const developerOptions = () => host.querySelector<HTMLDetailsElement>('.developer-settings')!
  const toggle = () => developerOptions().querySelector<HTMLInputElement>('input[role="switch"]')!
  await setup()
  expect(status()).toBeNull()
  openAccountMenu()
  act(() => host.querySelector<HTMLAnchorElement>('a[href="#/settings"]')!.click())
  await vi.waitFor(() => expect(developerOptions()).not.toBeNull())
  expect(developerOptions().open).toBe(false)
  expect(developerOptions().querySelector('summary')?.textContent).toBe('Developer options')
  expect(toggle().checked).toBe(false)
  act(() => { developerOptions().open = true; toggle().click() })
  expect(toggle().checked).toBe(true)
  expect(status()?.getAttribute('data-status')).toBe('joined')
  expect(status()?.getAttribute('role')).toBe('status')

  act(() => render(null, host))
  await setup()
  expect(toggle().checked).toBe(true)
  expect(status()).not.toBeNull()
  act(() => { developerOptions().open = true; toggle().click() })
  expect(toggle().checked).toBe(false)
  expect(status()).toBeNull()

  act(() => render(null, host))
  await setup()
  expect(toggle().checked).toBe(false)
  expect(status()).toBeNull()
})

it('announces sustained connection loss independently of the developer status display', async () => {
  const { setNetwork, preferences } = await setup()
  vi.useFakeTimers()
  try {
    expect(host.querySelector('.site-header .network')).toBeNull()
    setNetwork({ status: 'offline', peers: 0 })
    act(() => { vi.advanceTimersByTime(CONNECTION_GRACE_MS) })
    const ongoing = host.querySelector('.connection-toast')
    expect(ongoing?.textContent).toBe('Disconnected · Reconnecting…')
    act(() => preferences.setShowConnectionStatus(true))
    expect(host.querySelector('.site-header .network')?.getAttribute('data-status')).toBe('offline')
    expect(host.querySelector('.connection-toast')).toBe(ongoing)
    setNetwork({ status: 'joined', peers: 0 })
    expect(host.querySelector('.connection-toast')?.textContent).toBe('Reconnected')
    act(() => { vi.advanceTimersByTime(3000) })
    expect(host.querySelector('.connection-toast')).toBeNull()
  } finally { vi.useRealTimers() }
})

it('shares the segmented language control between header and form with independent selections', async () => {
  await setup('member')
  openAccountMenu()
  const headerLanguage = (lang: string) => host.querySelector<HTMLButtonElement>(`.site-header .language-switcher button[lang="${lang}"]`)!
  expect(headerLanguage('en').getAttribute('aria-pressed')).toBe('true')
  expect(headerLanguage('ja').textContent).toBe('JP')
  act(() => headerLanguage('zh-Hans').click())
  expect(localStorage.getItem('gdm-world:language')).toBe('zh')
  expect(headerLanguage('zh-Hans').getAttribute('aria-pressed')).toBe('true')
  act(() => host.querySelector<HTMLAnchorElement>('a[href="#/new"]')!.click())
  await vi.waitFor(() => expect(host.querySelector('.project-form')).not.toBeNull())
  const formLanguage = (lang: string) => host.querySelector<HTMLButtonElement>(`.project-form .language-switcher [lang="${lang}"]`)!
  expect(formLanguage('zh-Hans').getAttribute('aria-selected')).toBe('true')
  act(() => formLanguage('en').click())
  expect(formLanguage('en').getAttribute('aria-selected')).toBe('true')
  openAccountMenu()
  expect(headerLanguage('zh-Hans').getAttribute('aria-pressed')).toBe('true')
  act(() => headerLanguage('ja').click())
  expect(headerLanguage('ja').getAttribute('aria-pressed')).toBe('true')
  expect(formLanguage('en').getAttribute('aria-selected')).toBe('true')
  expect(host.querySelector('.project-form')?.textContent).toContain('原文: 中文')
})

it('filters a creator’s catalog to recruiting projects and updates the filter on sync', async () => {
  const author = await createDidIdentity()
  project = await upsert(author, { title: 'Train timetable' })
  projects = new Map([[PROJECT_ID, project]])
  history.replaceState(null, '', personHref(author.did))
  const { setProjects } = await setup()
  const recruitingId = '190b17ef-7ad2-43e4-b374-351e89cc5c45'
  const recruiting = await upsert(author, { projectId: recruitingId, title: 'Recruiting game', url: undefined,
    recruitment: { roles: ['programmer'], description: 'Help wanted', contact: 'https://example.com/apply' } })
  const entries = new Map([[PROJECT_ID, project], [recruitingId, recruiting]])
  act(() => host.querySelector<HTMLButtonElement>('.filter-toggle')!.click())
  const shown = () => [...host.querySelectorAll('[data-project]')].map(element => element.getAttribute('data-project'))
  const only = () => filters().querySelector<HTMLInputElement>('input[type="checkbox"]')!
  const search = filters().querySelector<HTMLInputElement>('input[type="search"]')!
  setProjects(entries)
  expect(only().checked).toBe(false)
  expect(shown()).toEqual([PROJECT_ID, recruitingId])
  expect(host.querySelector(`[data-project="${PROJECT_ID}"] .recruitment-badge`)).toBeNull()
  expect(host.querySelector(`[data-project="${recruitingId}"] .recruitment-badge`)?.textContent).toBe('Recruiting')
  act(() => only().click())
  expect(shown()).toEqual([recruitingId])
  act(() => card().click())
  expect(dialog().querySelector('.recruitment-details')?.textContent).toContain('Help wanted')
  expect(dialog().querySelector('.recruitment-details a')?.getAttribute('href')).toBe('https://example.com/apply')
  const closed = await upsert(author, { projectId: recruitingId, title: 'Recruiting game', url: undefined, updatedAt: 21, rev: 2 })
  setProjects(new Map([[PROJECT_ID, project], [recruitingId, closed]]))
  expect(shown()).toEqual([])
  expect(dialog().querySelector('.recruitment-details')).toBeNull()
  await act(async () => dialog().querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click())
  await vi.waitFor(() => expect(dialog()).toBeNull())
  setProjects(entries)
  act(() => { search.value = 'Train'; search.dispatchEvent(new InputEvent('input', { bubbles: true })) })
  expect(shown()).toEqual([])
  act(() => host.querySelector<HTMLButtonElement>('.empty-state button')!.click())
  expect(search.value).toBe('')
  expect(only().checked).toBe(false)
  expect(shown()).toEqual([PROJECT_ID, recruitingId])
})

it('continues recently opened works from the Garden in most-recent order', async () => {
  history.replaceState(null, '', '#/')
  const author = await createDidIdentity()
  const additional = await Promise.all(Array.from({ length: 5 }, (_, index) =>
    upsert(author, { projectId: crypto.randomUUID(), title: `Work ${index + 1}` })))
  projects = new Map([project, ...additional].map(work => [work.projectId, work]))
  const { setProjects } = await setup()
  const continueSection = () => host.querySelector('section[aria-labelledby="garden-continue-title"]')
  const navigate = (hash: string) => act(() => {
    history.replaceState(null, '', hash)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })

  expect(continueSection()).toBeNull()
  navigate(detailHash)
  expect(createLocalPreferences().getRecentProjects()).toEqual([PROJECT_ID])
  for (const work of additional) navigate(`#/p/${work.projectId}`)
  const newestFirst = additional.map(work => work.projectId).reverse()
  expect(createLocalPreferences().getRecentProjects()).toEqual(newestFirst)
  navigate(`#/p/${newestFirst[2]}`)
  const reordered = [newestFirst[2], newestFirst[0], newestFirst[1], ...newestFirst.slice(3)]
  expect(createLocalPreferences().getRecentProjects()).toEqual(reordered)

  const available = new Map(projects)
  available.delete(reordered[1])
  setProjects(available)
  navigate('#/')
  expect(continueSection()?.querySelector('h2')?.textContent).toBe('Continue where you left off')
  const links = [...continueSection()!.querySelectorAll('a')]
  expect(links.map(link => [link.hash, link.textContent])).toEqual(
    reordered.filter(id => available.has(id)).map(id => [`#/p/${id}`, available.get(id)!.title]),
  )
  act(() => links[0].click())
  expect(dialog().querySelector('h1')?.textContent).toBe(links[0].textContent)
  navigate('#/')
  setProjects(new Map([[PROJECT_ID, project]]))
  expect(continueSection()).toBeNull()
})

it('opens the dialog over the existing catalog and returns to the card on backdrop dismissal', async () => {
  await setup()
  const scrollTo = vi.spyOn(window, 'scrollTo')
  window.scrollTo(0, 320)
  scrollTo.mockClear()
  const focusMain = vi.spyOn(host.querySelector('main')!, 'focus')
  const back = vi.spyOn(history, 'back')
  const search = filters().querySelector('input')!
  act(() => {
    search.value = 'train'
    search.dispatchEvent(new InputEvent('input', { bubbles: true }))
  })
  const opener = card()
  act(() => opener.click())

  expect(location.hash).toBe(detailHash)
  expect(dialog().open).toBe(true)
  expect(dialog().querySelector('h1')!.id).toBe(dialog().getAttribute('aria-labelledby'))
  expect(dialog().querySelector('h1')!.textContent).toBe(project.title)
  expect(dialog().querySelector('.back-link')).toBeNull()
  expect(card()).toBe(opener)
  expect(filters().querySelector('input')).toBe(search)
  expect(search.value).toBe('train')

  dialog().querySelector<HTMLButtonElement>('[aria-label="Close"]')!.focus()
  await act(async () => {
    press(dialog())
    dialog().click()
  })
  await vi.waitFor(() => expect(dialog()).toBeNull())
  expect(back).toHaveBeenCalledTimes(1)
  expect(location.hash).toBe('#/works')
  expect(card()).toBe(opener)
  expect(document.activeElement).toBe(opener)
  expect(search.value).toBe('train')
  expect(window.scrollY).toBe(320)
  expect(scrollTo).not.toHaveBeenCalled()
  expect(focusMain).not.toHaveBeenCalled()
})

it('shares the absolute work link with the native share sheet', async () => {
  const share = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { ...navigator, share })
  history.replaceState(null, '', detailHash)
  await setup()

  await act(async () => dialog().querySelector<HTMLButtonElement>('button[aria-label="Share"]')!.click())

  expect(share).toHaveBeenCalledExactlyOnceWith({
    title: project.title,
    url: new URL(detailHash, location.href).href,
  })
})

it('copies the absolute work link and shows a toast when native sharing is unavailable', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText } })
  history.replaceState(null, '', detailHash)
  await setup()

  await act(async () => dialog().querySelector<HTMLButtonElement>('button[aria-label="Share"]')!.click())

  expect(writeText).toHaveBeenCalledExactlyOnceWith(new URL(detailHash, location.href).href)
  expect(dialog().querySelector('.toast-region[role="status"]')?.textContent).toBe('Copied')
})

const invite = () => host.querySelector<HTMLElement>('.feedback-invite')
const inviteButton = (label: string) => [...invite()!.querySelectorAll('button')].find(button => button.textContent === label)!
async function visit(hash: string) {
  await act(async () => {
    history.pushState(null, '', hash)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
}
async function submitProject() {
  await act(async () => {
    host.querySelector('.project-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  await vi.waitFor(() => expect(dialog()?.querySelector('h1')?.textContent).toBe(project.title))
}
async function postProject(viewer: 'author' | 'member' = 'author') {
  projects = new Map()
  history.replaceState(null, '', '#/new')
  const runtime = await setup(viewer)
  act(() => { runtime.preferences.setDraft('new', { ...emptyDraft(), title: project.title, summary: project.summary }) })
  await submitProject()
  expect(runtime.saveProject).toHaveBeenCalledOnce()
  return runtime
}

it.each(['ja', 'en', 'zh'] as const)('invites the author to share a newly posted work in %s, without sending anything itself', async language => {
  localStorage.setItem('gdm-world:language', language)
  const share = vi.fn()
  const writeText = vi.fn()
  vi.stubGlobal('navigator', { ...navigator, share, clipboard: { writeText } })
  await postProject()
  const t = messages[language].feedbackInvite
  expect(invite()?.textContent).toContain(t.title)
  expect(invite()?.textContent).toContain(t.hint)
  expect(inviteButton(t.share)).toBeDefined()
  expect(share).not.toHaveBeenCalled()
  expect(writeText).not.toHaveBeenCalled()

  act(() => inviteButton(t.dismiss).click())
  expect(invite()).toBeNull()
  expect(dialog().open).toBe(true)
  expect(document.activeElement?.getAttribute('aria-label')).toBe(messages[language].share)
})

it.each([
  ['the work is reopened', async () => { await visit('#/works'); await vi.waitFor(() => expect(dialog()).toBeNull()) }],
  ['an edit is saved', async () => { await visit(`#/edit/${PROJECT_ID}`); await submitProject() }],
])('does not repeat the invitation after %s', async (_, leave) => {
  await postProject()
  expect(invite()).not.toBeNull()
  await leave()
  await visit(detailHash)
  expect(dialog().querySelector('h1')?.textContent).toBe(project.title)
  expect(invite()).toBeNull()
})

it('does not repeat the invitation when the work is reopened before its exit animation finishes', async () => {
  await postProject()
  const modal = dialog()
  let finish!: () => void
  const finished = new Promise<void>(resolve => { finish = resolve })
  Object.defineProperty(modal, 'getAnimations', { value: () => [{ finished }] })
  expect(invite()).not.toBeNull()

  await visit('#/works')
  expect(modal.dataset.leaving).toBe('true')
  await visit(detailHash)
  expect(dialog()).toBe(modal)
  expect(modal.dataset.leaving).toBe('false')
  expect(invite()).toBeNull()

  await act(async () => finish())
  expect(dialog()).toBe(modal)
  expect(invite()).toBeNull()
})

it('does not invite on a direct visit, on saving an edit, or to anyone but the author', async () => {
  history.replaceState(null, '', detailHash)
  const { saveProject } = await setup('author')
  expect(dialog().open).toBe(true)
  expect(invite()).toBeNull()
  await visit(`#/edit/${PROJECT_ID}`)
  await submitProject()
  expect(saveProject).toHaveBeenCalledOnce()
  expect(invite()).toBeNull()

  act(() => render(null, host))
  await postProject('member')
  expect(invite()).toBeNull()
})

it('says who can open the link of a work with limited visibility', async () => {
  project = { ...project, visibility: 'members' }
  await postProject()
  expect(invite()?.textContent).toContain(messages.en.visibility.readers.members)
  expect(invite()?.textContent).not.toContain(messages.en.feedbackInvite.hint)
})

it.each([
  ['shared', () => Promise.resolve(), undefined],
  ['canceled', () => Promise.reject(new DOMException('', 'AbortError')), undefined],
  ['failed', () => Promise.reject(new DOMException('', 'NotAllowedError')), 'Sharing failed'],
])('keeps the invitation when native sharing is %s', async (_, result, alert) => {
  const share = vi.fn(result)
  const writeText = vi.fn()
  vi.stubGlobal('navigator', { ...navigator, share, clipboard: { writeText } })
  await postProject()
  await act(async () => inviteButton('Share link').click())
  expect(share).toHaveBeenCalledExactlyOnceWith({ title: project.title, url: new URL(detailHash, location.href).href })
  expect(writeText).not.toHaveBeenCalled()
  expect(dialog().querySelector('.toast-region')?.textContent).toBe(alert)
  expect(invite()).not.toBeNull()
})

it.each([
  ['copied', () => Promise.resolve(), 'status', 'Copied'],
  ['not copied', () => Promise.reject(new Error('denied')), 'alert', 'Copy failed'],
])('reports when the invitation link is %s', async (_, result, role, message) => {
  const writeText = vi.fn(result)
  vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText } })
  await postProject()
  await act(async () => inviteButton('Share link').click())
  expect(writeText).toHaveBeenCalledExactlyOnceWith(new URL(detailHash, location.href).href)
  expect(dialog().querySelector(`.toast-region[role="${role}"]`)?.textContent).toBe(message)
  expect(invite()).not.toBeNull()
})

const recentWork = (age = 0): Partial<typeof project> => ({ createdAt: Date.now() - age, updatedAt: Date.now() })
const feedbackRequests = {
  ja: ['この作品の感想を聞かせてください。', '作者からの質問：Was it fun?'],
  en: ['I’d love to hear what you think of this work.', 'Question from the author: Was it fun?'],
  zh: ['欢迎告诉我你对这个作品的感想。', '作者的提问：Was it fun?'],
}
async function pressShare(via: 'share' | 'copy', language: 'ja' | 'en' | 'zh' = 'en') {
  const share = vi.fn().mockResolvedValue(undefined)
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { ...navigator, share: via === 'share' ? share : undefined, clipboard: { writeText } })
  await act(async () => dialog().querySelector<HTMLButtonElement>(`button[aria-label="${messages[language].share}"]`)!.click())
  return via === 'share' ? share : writeText
}

it.each(['ja', 'en', 'zh'] as const)('adds a feedback request and any question when authors share a recent work in %s', async language => {
  localStorage.setItem('gdm-world:language', language)
  const url = new URL(detailHash, location.href).href
  const [request, question] = feedbackRequests[language]
  for (const reviewQuestion of [undefined, 'Was it fun?']) {
    project = { ...project, ...recentWork(), reviewQuestion }
    projects = new Map([[PROJECT_ID, project]])
    history.replaceState(null, '', detailHash)
    await setup('author')
    const lines = reviewQuestion ? [request, question] : [request]
    expect(await pressShare('share', language)).toHaveBeenCalledExactlyOnceWith({ title: project.title, text: lines.join('\n'), url })
    expect(await pressShare('copy', language)).toHaveBeenCalledExactlyOnceWith([...lines, url].join('\n'))
    act(() => render(null, host))
  }
})

it('adds the feedback request when sharing from the invitation after posting', async () => {
  project = { ...project, ...recentWork(), reviewQuestion: 'Was it fun?' }
  await postProject()
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText } })
  await act(async () => inviteButton('Share link').click())
  expect(writeText).toHaveBeenCalledExactlyOnceWith([...feedbackRequests.en, new URL(detailHash, location.href).href].join('\n'))
})

it('stops adding the feedback request once 7 days have passed, even while the work stays open', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now())
  project = { ...project, ...recentWork(7 * 24 * 60 * 60_000), reviewQuestion: 'Was it fun?' }
  projects = new Map([[PROJECT_ID, project]])
  history.replaceState(null, '', detailHash)
  await setup('author')
  const url = new URL(detailHash, location.href).href
  expect(await pressShare('copy')).toHaveBeenCalledExactlyOnceWith([...feedbackRequests.en, url].join('\n'))
  now.mockReturnValue(Date.now() + 1)
  expect(await pressShare('copy')).toHaveBeenCalledExactlyOnceWith(url)
  expect(await pressShare('share')).toHaveBeenCalledExactlyOnceWith({ title: project.title, url })
})

it.each(['admin', 'member', 'public'] as const)('shares only the link of a recent work for a viewer who is not its author (%s)', async viewer => {
  project = { ...project, ...recentWork(), reviewQuestion: 'Was it fun?' }
  projects = new Map([[PROJECT_ID, project]])
  history.replaceState(null, '', detailHash)
  await setup(viewer)
  const url = new URL(detailHash, location.href).href
  expect(await pressShare('share')).toHaveBeenCalledExactlyOnceWith({ title: project.title, url })
  expect(await pressShare('copy')).toHaveBeenCalledExactlyOnceWith(url)
})

it('ignores panel clicks and drags from the panel onto the backdrop', async () => {
  history.replaceState(null, '', detailHash)
  await setup()
  const panel = dialog().querySelector<HTMLElement>('.project-dialog-panel')!
  await act(async () => {
    press(panel)
    panel.click()
    press(panel)
    dialog().click()
  })
  expect(dialog().open).toBe(true)
  expect(location.hash).toBe(detailHash)
})

it('handles Escape on a deep link and keeps the dialog open until its exit animation finishes', async () => {
  history.replaceState(null, '', detailHash)
  await setup()
  const modal = dialog()
  let finish!: () => void
  const finished = new Promise<void>(resolve => { finish = resolve })
  Object.defineProperty(modal, 'getAnimations', { value: () => [{ finished }] })
  const historyLength = history.length
  const back = vi.spyOn(history, 'back')
  const cancel = new Event('cancel', { cancelable: true })
  act(() => { modal.dispatchEvent(cancel) })

  expect(cancel.defaultPrevented).toBe(true)
  expect(location.hash).toBe('#/works')
  expect(history.length).toBe(historyLength)
  expect(back).not.toHaveBeenCalled()
  expect(modal.open).toBe(true)
  expect(modal.dataset.leaving).toBe('true')

  await act(async () => finish())
  await vi.waitFor(() => expect(dialog()).toBeNull())
  expect(modal.open).toBe(false)
})

it.each([
  ['ja', '作品を探しています…', '作品が見つかりません。', '作品を探す', '庭園に戻る'],
  ['en', 'Finding this work…', 'Work not found.', 'Explore works', 'Back to garden'],
  ['zh', '正在查找此作品…', '找不到此作品。', '探索作品', '返回庭园'],
])('waits for a shared work and offers recovery links in %s', async (language, finding, missing, explore, garden) => {
  localStorage.setItem('gdm-world:language', language)
  projects = new Map()
  const { setProjects, trackProject } = await setup()
  vi.useFakeTimers()
  try {
    act(() => {
      history.replaceState(null, '', detailHash)
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    const status = dialog().querySelector('[role="status"]')
    expect(status?.textContent).toBe(finding)
    expect(dialog().querySelector('a[href="#/works"]')).toBeNull()
    act(() => { vi.advanceTimersByTime(CATALOG_GRACE_MS - 1) })
    expect(status?.textContent).toBe(finding)
    act(() => { vi.advanceTimersByTime(1) })
    expect(status?.textContent).toBe(missing)
    expect(dialog().querySelector('a[href="#/works"]')?.textContent).toBe(explore)
    expect(dialog().querySelector('a[href="#/"]')?.textContent).toBe(garden)
    expect(trackProject).not.toHaveBeenCalled()

    setProjects(new Map([[PROJECT_ID, project]]))
    expect(dialog().querySelector('h1')?.textContent).toBe(project.title)
    expect(dialog().querySelector('a[href="#/works"]')).toBeNull()
    expect(trackProject).toHaveBeenCalledExactlyOnceWith(PROJECT_ID, 'detail')
  } finally {
    vi.useRealTimers()
  }
})

it('updates a waiting deep-linked project when it arrives and closes with the icon', async () => {
  history.replaceState(null, '', detailHash)
  projects = new Map()
  const { setProjects, trackProject } = await setup()
  const modal = dialog()
  expect(document.getElementById(modal.getAttribute('aria-labelledby')!)?.textContent).toBe('Finding this work…')
  expect(filters()).toBeTruthy()
  expect(trackProject).not.toHaveBeenCalled()

  setProjects(new Map([[PROJECT_ID, project]]))
  expect(dialog()).toBe(modal)
  expect(modal.querySelector('h1')?.textContent).toBe(project.title)
  expect(card().textContent).toBe(project.title)
  expect(trackProject).toHaveBeenCalledExactlyOnceWith(PROJECT_ID, 'detail')

  await act(async () => modal.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click())
  await vi.waitFor(() => expect(dialog()).toBeNull())
  expect(location.hash).toBe('#/works')
})

it.each(['#/works', detailHash])('shows a fatal startup error at %s', async route => {
  history.replaceState(null, '', route)
  vi.mocked(createRuntime).mockRejectedValueOnce(new Error('Local identity is unavailable'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  await setup()
  if (route === detailHash) await vi.waitFor(() => expect(dialog().querySelector('[role="alert"]')?.textContent).toContain('could not start'))
  else {
    await vi.waitFor(() => expect(host.querySelector('.connection-toast')).not.toBeNull())
    expect(host.querySelector('.works-card')).not.toBeNull()
  }
})

it('closes to the catalog after a successful delete', async () => {
  const { deleteProject } = await setup('author')
  act(() => card().click())
  act(() => dialog().querySelector<HTMLButtonElement>('[aria-label="Delete"]')!.click())
  const confirm = dialog().querySelector<HTMLDialogElement>('.confirm-dialog')!
  expect(confirm.open).toBe(true)
  await act(async () => confirm.close('confirm'))
  await vi.waitFor(() => expect(dialog()).toBeNull())
  expect(deleteProject).toHaveBeenCalledExactlyOnceWith(PROJECT_ID)
  expect(location.hash).toBe('#/works')
  expect(card()).toBeNull()
})

it('navigates to the full-page edit form from the dialog', async () => {
  await setup('author')
  act(() => card().click())
  const scrollTo = vi.spyOn(window, 'scrollTo')
  act(() => dialog().querySelector<HTMLAnchorElement>('[aria-label="Edit"]')!.click())
  await vi.waitFor(() => expect(host.querySelector('main form')).toBeTruthy())
  expect(location.hash).toBe(`#/edit/${PROJECT_ID}`)
  expect(dialog()).toBeNull()
  expect(filters()).toBeNull()
  expect(document.activeElement).toBe(host.querySelector('main'))
  expect(scrollTo).toHaveBeenCalledWith(0, 0)
})

it.each(['author', 'admin', 'member', 'public'] as const)('gates dialog stats for %s viewers', async viewer => {
  history.replaceState(null, '', detailHash)
  const { getProjectStats } = await setup(viewer)
  const stats = dialog().querySelector('[aria-label="Project engagement"]')
  if (viewer === 'author' || viewer === 'admin') {
    expect(getProjectStats).toHaveBeenCalledWith(PROJECT_ID)
    expect(stats?.querySelector('[aria-label="Last 7 days"]')?.textContent).toBe('7d')
    expect(stats?.querySelector('[aria-label="Last 30 days"]')?.textContent).toBe('30d')
    expect(stats?.querySelectorAll('tbody tr')).toHaveLength(3)
    expect(stats?.querySelectorAll('svg rect')).toHaveLength(30)
  } else {
    expect(getProjectStats).not.toHaveBeenCalled()
    expect(stats).toBeNull()
  }
})

it.each(['https://example.com/game', 'http://example.com/game'])('opens Play links in a new tab and tracks Play and external Open activation (%s)', async gameUrl => {
  history.replaceState(null, '', '#/')
  project = { ...project, gameUrl }
  projects = new Map([[PROJECT_ID, project]])
  const { trackProject, setPlaying } = await setup()
  const cardPlay = host.querySelector<HTMLAnchorElement>('.work-actions a.primary')!
  const overlayPlay = host.querySelector<HTMLAnchorElement>('a.work-play')!
  const cardLink = host.querySelector<HTMLAnchorElement>('.work-actions a.button:not(.primary)')!
  // Allow the link handlers to track activation without navigating away in the test.
  host.addEventListener('click', event => event.preventDefault())
  host.addEventListener('auxclick', event => event.preventDefault())
  act(() => cardLink.click())
  act(() => cardPlay.click())
  act(() => overlayPlay.click())
  act(() => card().click())
  const detailPlay = dialog().querySelector<HTMLAnchorElement>('.detail-panel .actions a.primary')!
  const detailLink = dialog().querySelector<HTMLAnchorElement>('.detail-panel .actions a.button:not(.primary)')!
  for (const link of [cardPlay, overlayPlay, detailPlay]) {
    expect(link.getAttribute('href')).toBe(gameUrl)
    expect(link.target).toBe('_blank')
    expect(link.rel).toBe('noopener noreferrer')
    expect(link.textContent).toBe('Play (opens in a new tab)')
  }
  act(() => { detailLink.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 })) })
  act(() => detailPlay.click())
  expect(dialog().open).toBe(true)
  expect(host.querySelectorAll('dialog')).toHaveLength(1)
  expect(trackProject.mock.calls).toEqual([[PROJECT_ID, 'click'], [PROJECT_ID, 'click'], [PROJECT_ID, 'click'], [PROJECT_ID, 'detail'], [PROJECT_ID, 'click'], [PROJECT_ID, 'click']])
  expect(setPlaying.mock.calls).toEqual([[PROJECT_ID], [PROJECT_ID], [PROJECT_ID]])
})

it('prepares each local glow before hover and retains the cached layers through pointer, focus and dialog changes', async () => {
  history.replaceState(null, '', '#/')
  vi.stubGlobal('IntersectionObserver', undefined)
  try {
  const other = { ...project, projectId: crypto.randomUUID(), title: 'Other game' }
  projects = new Map([[PROJECT_ID, project], [other.projectId, other]])
  await setup()
  const items = [...host.querySelectorAll<HTMLLIElement>('.work-grid > li')]
  const [item, neighbor] = items
  const images = items.map(card => {
    const image = card.querySelector<HTMLImageElement>('.thumbnail img')
      ?? card.querySelector('.thumbnail')!.appendChild(document.createElement('img'))
    image.src = project.thumbnailUrl!
    return image
  })
  const enter = (card = item, pointerType = 'mouse') => card.dispatchEvent(new PointerEvent('pointerenter', { pointerType }))
  const leave = (card = item) => card.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }))
  const grid = host.querySelector<HTMLElement>('.work-grid')!
  const layers = items.map(item => item.querySelector<HTMLElement>('.card-ambient')!)
  expect(layers.every(layer => layer && !layer.dataset.source)).toBe(true)
  expect(grid.dataset.ambientEnabled).toBe('true')
  // happy-dom does not load external images; mark each thumbnail as loaded.
  images.forEach(image => { image.dataset.loaded = 'true' })
  await vi.waitFor(() => expect(layers.every(layer => layer.dataset.source === 'accent')).toBe(true))
  act(() => { enter(); leave(); enter(neighbor); leave(neighbor); enter(item, 'touch') })
  act(() => card().focus())
  expect(items.map(item => item.querySelector('.card-ambient'))).toEqual(layers)
  expect(layers.every(layer => layer.dataset.source === 'accent' && !layer.hasAttribute('data-active'))).toBe(true)
  act(() => card().click())
  expect(grid.dataset.ambientEnabled).toBe('false')
  expect(items.map(item => item.querySelector('.card-ambient'))).toEqual(layers)
  } finally { vi.unstubAllGlobals() }
})

it('keeps the CSS focus glow available on coarse pointers without activating flowing messages', async () => {
  history.replaceState(null, '', '#/')
  finePointer = false
  const { setReviews } = await setup()
  const review = await makeWire(await createDidIdentity(), { type: 'gdmw:review', projectId: PROJECT_ID, reviewId: crypto.randomUUID(), text: 'Nice!', createdAt: 20, updatedAt: 20 })
  setReviews([review])
  const item = host.querySelector<HTMLLIElement>('.work-grid > li')!
  vi.useFakeTimers()
  try {
    act(() => { item.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' })); card().focus() })
    act(() => { vi.advanceTimersByTime(MESSAGE_HOVER_MS) })
    expect(item.querySelector('.card-ambient')).not.toBeNull()
    expect(item.querySelector('.review-ticker')).toBeNull()
  } finally { vi.useRealTimers() }
})

it('opens the author page from a card and keeps it behind a project opened there', async () => {
  history.replaceState(null, '', '#/')
  await setup()
  const author = host.querySelector<HTMLAnchorElement>('.work-meta .author-link')!
  expect(author.textContent).toBe('Team Sakura')
  expect(author.getAttribute('href')).toBe(`#/u/${project.fromId}`)
  await act(async () => {
    location.hash = author.getAttribute('href')!
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  const profile = host.querySelector<HTMLElement>('.profile-panel')!
  expect(profile.querySelector('h1')!.textContent).toBe('Team Sakura')
  expect(profile.querySelector('.profile-bio strong')!.textContent).toBe('games')
  expect(profile.querySelector('.inline-edit-trigger')).toBeNull()
  expect(host.querySelectorAll('.work-grid > li')).toHaveLength(1)

  const opener = card()
  act(() => opener.click())
  expect(location.hash).toBe(detailHash)
  expect(dialog().open).toBe(true)
  expect(host.querySelector('.profile-panel')).toBe(profile)
  expect(card()).toBe(opener)
})

function profileEdit(label: string) {
  act(() => host.querySelector<HTMLButtonElement>(`.profile-panel button[aria-label="${label}"]`)!.click())
}

function editKey(input: HTMLElement, key: string, modifiers: KeyboardEventInit = {}) {
  input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers }))
}

function editValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  act(() => {
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('opens each profile text field inline, saves on Enter and blur, and restores focus', async () => {
  history.replaceState(null, '', `#/u/${project.fromId}`)
  const { saveProfile } = await setup('author')
  profileEdit('Edit display name')
  const name = host.querySelector<HTMLInputElement>('.profile-panel input[aria-label="Display name"]')!
  expect(document.activeElement).toBe(name)
  expect(name.maxLength).toBe(LIMITS.displayName)
  editValue(name, 'New name')
  await act(async () => editKey(name, 'Enter'))
  expect(saveProfile).toHaveBeenCalledWith({ displayName: 'New name' })
  await vi.waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Edit display name'))
  expect(host.querySelector('.profile-panel h1')?.textContent).toBe('New name')
  profileEdit('Edit about')
  const bio = host.querySelector<HTMLTextAreaElement>('.profile-bio textarea')!
  editValue(bio, 'Hello')
  await act(async () => editKey(bio, 'Enter'))
  expect(saveProfile).toHaveBeenCalledTimes(1)
  await act(async () => bio.blur())
  await vi.waitFor(() => expect(host.querySelector('.profile-bio textarea')).toBeNull())
  expect(saveProfile).toHaveBeenCalledWith({ bio: 'Hello' })
  expect(host.querySelector('.toast')?.textContent).toBe('Saved')
})

it('adds, labels, reorders and removes profile links inline without changing the bio', async () => {
  history.replaceState(null, '', `#/u/${project.fromId}`)
  const { saveProfile } = await setup('author')
  const section = host.querySelector('.profile-links-section')!
  const click = (text: string) => [...section.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === text)!.click()
  const form = () => section.querySelector<HTMLFormElement>('.profile-link-form')!
  const url = () => form().querySelector<HTMLInputElement>('input[type="url"]')!
  const submit = () => { form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) }
  act(() => click('Add link'))
  expect(document.activeElement).toBe(url())
  editValue(url(), 'javascript:alert(1)')
  act(submit)
  expect(section.querySelector('[role="alert"]')).not.toBeNull()
  expect(saveProfile).not.toHaveBeenCalled()
  editValue(url(), 'https://github.com/sakura')
  expect(form().querySelector('input:not([type="url"])')?.getAttribute('placeholder')).toBe('GitHub')
  await act(async () => submit())
  expect(saveProfile).toHaveBeenLastCalledWith({ links: [{ url: 'https://github.com/sakura' }] })
  expect(section.querySelector('.profile-link-chip')?.textContent).toBe('GitHub')
  await vi.waitFor(() => expect(form()).toBeNull())
  act(() => click('Add link'))
  editValue(url(), 'https://example.com')
  editValue(form().querySelector<HTMLInputElement>('input:not([type="url"])')!, 'Portfolio')
  await act(async () => submit())
  await vi.waitFor(() => expect(form()).toBeNull())
  expect(saveProfile).toHaveBeenLastCalledWith({ links: [{ url: 'https://github.com/sakura' }, { url: 'https://example.com', label: 'Portfolio' }] })
  act(() => click('Edit links'))
  const chips = () => [...section.querySelectorAll<HTMLAnchorElement>('.profile-link-chip')].map(link => link.textContent)
  expect(chips()).toEqual(['GitHub', 'Portfolio'])
  await act(async () => section.querySelectorAll<HTMLButtonElement>('[aria-label="Move up"]')[1].click())
  await vi.waitFor(() => expect(chips()).toEqual(['Portfolio', 'GitHub']))
  const edit = () => section.querySelector<HTMLButtonElement>('[aria-label="Edit links: Portfolio"]')!
  await vi.waitFor(() => expect(edit().disabled).toBe(false))
  act(() => edit().click())
  editValue(form().querySelector<HTMLInputElement>('input:not([type="url"])')!, 'My work')
  await act(async () => submit())
  await vi.waitFor(() => expect(form()).toBeNull())
  const remove = (label: string) => section.querySelector<HTMLButtonElement>(`[aria-label="Delete: ${label}"]`)!
  await vi.waitFor(() => expect(chips()).toEqual(['My work', 'GitHub']))
  await vi.waitFor(() => expect(remove('GitHub').disabled).toBe(false))
  await act(async () => remove('GitHub').click())
  await vi.waitFor(() => expect(chips()).toEqual(['My work']))
  await vi.waitFor(() => expect(remove('My work').disabled).toBe(false))
  await act(async () => remove('My work').click())
  expect(saveProfile).toHaveBeenLastCalledWith({ links: [] })
  await vi.waitFor(() => expect(chips()).toEqual([]))
})

it('shows public profile links with labels and no editing controls', async () => {
  history.replaceState(null, '', `#/u/${project.fromId}`)
  await setup('public', undefined, undefined, [{ url: 'https://example.com', label: 'Portfolio' }])
  const link = host.querySelector<HTMLAnchorElement>('.profile-panel .profile-link-chip')!
  expect(link.textContent).toBe('Portfolio')
  expect(link.target).toBe('_blank')
  expect(link.rel).toBe('noopener noreferrer me')
  expect(host.querySelector('.profile-links-section')).toBeNull()
})

it('validates required and length limits, cancels with Escape, and supports Ctrl+Enter for bio', async () => {
  history.replaceState(null, '', `#/u/${project.fromId}`)
  const { saveProfile } = await setup('author')
  profileEdit('Edit display name')
  const name = host.querySelector<HTMLInputElement>('.profile-panel input')!
  name.value = '   '
  act(() => editKey(name, 'Enter'))
  expect(name.getAttribute('aria-invalid')).toBe('true')
  expect(host.querySelector('.inline-edit-error')?.textContent).toBe('Fill in this field.')
  name.value = 'x'.repeat(LIMITS.displayName + 1)
  act(() => editKey(name, 'Enter'))
  expect(host.querySelector('.inline-edit-error')?.textContent).toContain(String(LIMITS.displayName))
  act(() => editKey(name, 'Escape'))
  expect(saveProfile).not.toHaveBeenCalled()
  expect(host.querySelector('.profile-panel h1')!.textContent).toBe('Team Sakura')
  profileEdit('Edit about')
  const bio = host.querySelector<HTMLTextAreaElement>('.profile-bio textarea')!
  bio.value = 'Updated'
  await act(async () => editKey(bio, 'Enter', { ctrlKey: true }))
  expect(saveProfile).toHaveBeenCalledExactlyOnceWith({ bio: 'Updated' })
})

it('retains the inline draft and displays a nearby error when saving fails', async () => {
  history.replaceState(null, '', `#/u/${project.fromId}`)
  const { saveProfile } = await setup('author')
  saveProfile.mockRejectedValueOnce(new Error('Offline'))
  profileEdit('Edit display name')
  const name = host.querySelector<HTMLInputElement>('.profile-panel input')!
  act(() => {
    name.value = 'New name'
    name.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => editKey(name, 'Enter'))
  expect(name.value).toBe('New name')
  await vi.waitFor(() => expect(host.querySelector('.inline-edit-error')?.textContent).toBe('Offline'))
  expect(host.querySelector('.toast')?.textContent).toBe('Could not save')
  await act(async () => editKey(name, 'Enter'))
  expect(saveProfile).toHaveBeenCalledTimes(2)
  await vi.waitFor(() => expect(host.querySelector('.profile-panel input')).toBeNull())
})

it('queues overlapping inline saves without reverting the first saved field', async () => {
  history.replaceState(null, '', `#/u/${project.fromId}`)
  const { saveProfile } = await setup('author')
  const write = saveProfile.getMockImplementation()!
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  saveProfile.mockImplementationOnce(async fields => { await gate; await write(fields) })
  profileEdit('Edit display name')
  const name = host.querySelector<HTMLInputElement>('.profile-panel input')!
  editValue(name, 'New name')
  await act(async () => editKey(name, 'Enter'))
  expect(name.readOnly).toBe(true)
  expect(host.querySelector('.toast')?.textContent).toBe('Saving…')
  profileEdit('Edit about')
  const bio = host.querySelector<HTMLTextAreaElement>('.profile-bio textarea')!
  editValue(bio, 'New bio')
  await act(async () => editKey(bio, 'Enter', { ctrlKey: true }))
  expect(saveProfile).toHaveBeenCalledTimes(1)
  await act(async () => release())
  await vi.waitFor(() => expect(saveProfile).toHaveBeenLastCalledWith({ bio: 'New bio' }))
  await vi.waitFor(() => expect(host.querySelector('.profile-bio textarea')).toBeNull())
  expect(host.querySelector('.profile-panel h1')?.textContent).toBe('New name')
  expect(host.querySelector('.profile-bio')?.textContent).toBe('New bio')
})

it('uploads a profile image with the profile uploader and includes it when saving', async () => {
  history.replaceState(null, '', `#/u/${project.fromId}`)
  const cid = 'A'.repeat(32)
  const upload = vi.spyOn(identity, 'uploadProfileImage').mockResolvedValue(cid)
  vi.spyOn(profileBackend, 'loadProfileImage').mockResolvedValue('blob:avatar')
  vi.spyOn(profileBackend, 'loadLegacyProfileImage').mockResolvedValue('blob:avatar')
  const { saveProfile } = await setup('author')
  profileEdit('Edit profile image')
  const form = host.querySelector<HTMLFormElement>('.profile-avatar-edit')!
  const picker = form.querySelector<HTMLInputElement>('input[type="file"]')!
  const file = new File(['image'], 'avatar.png', { type: 'image/png' })
  const transfer = new DataTransfer()
  transfer.items.add(file)
  picker.files = transfer.files
  await act(async () => { picker.dispatchEvent(new Event('change', { bubbles: true })) })
  expect(upload).toHaveBeenCalledExactlyOnceWith(file)
  await vi.waitFor(() => expect(form.querySelector('.avatar-editor img')?.getAttribute('src')).toBe('blob:avatar'))
  await act(async () => form.requestSubmit())
  expect(saveProfile).toHaveBeenCalledWith({ imageCid: cid })
})

it('displays and removes an existing profile image', async () => {
  history.replaceState(null, '', `#/u/${project.fromId}`)
  const cid = 'A'.repeat(32)
  vi.spyOn(profileBackend, 'loadLegacyProfileImage').mockResolvedValue('blob:avatar')
  const { saveProfile } = await setup('author', undefined, cid)
  await vi.waitFor(() => expect(host.querySelector('.profile-panel h1 .avatar img')).not.toBeNull())
  expect(host.querySelector('.app-controls .avatar img')).not.toBeNull()
  expect(host.querySelector('.work-meta .avatar img')).not.toBeNull()
  profileEdit('Edit profile image')
  const form = host.querySelector<HTMLFormElement>('.profile-avatar-edit')!
  act(() => [...form.querySelectorAll('button')].find(button => button.textContent === 'Remove image')!.click())
  expect(form.querySelector('.avatar-editor .avatar svg')).not.toBeNull()
  await act(async () => form.requestSubmit())
  expect(saveProfile).toHaveBeenCalledWith({ imageCid: null })
})

it('opens a tag page from a card, shows exact and related games, and preserves it behind the project dialog', async () => {
  history.replaceState(null, '', '#/')
  const identity = await createDidIdentity()
  const tag = 'RPG / 日本語'
  const thumbnailUrl = 'https://example.com/cover.png'
  project = await upsert(identity, { title: 'Main game', tags: [tag, 'story'], thumbnailUrl })
  const related = await upsert(identity, { projectId: '190b17ef-7ad2-43e4-b374-351e89cc5c45', title: 'Related game', tags: ['Story'], thumbnailUrl })
  const unrelated = await upsert(identity, { projectId: '190b17ef-7ad2-43e4-b374-351e89cc5c46', title: 'Unrelated game', tags: ['action'], thumbnailUrl })
  projects = new Map([project, related, unrelated].map(item => [item.projectId, item]))
  const { trackProject } = await setup()
  const link = host.querySelector<HTMLAnchorElement>(`.work-tags a[href="${tagHref(tag)}"]`)!
  expect(link.tabIndex).toBe(0)
  const bubbled = vi.fn()
  link.closest('article')!.addEventListener('click', bubbled)
  await act(async () => link.click())
  await vi.waitFor(() => expect(host.querySelector('.tag-page')).not.toBeNull())
  expect(location.hash).toBe(tagHref(tag))
  expect(bubbled).not.toHaveBeenCalled()
  expect(dialog()).toBeNull()
  expect(trackProject).not.toHaveBeenCalled()
  expect(host.querySelector('#tag-heading')?.textContent).toContain(tag)
  expect([...host.querySelectorAll('.tag-section .work-grid .card-title')].map(item => item.textContent)).toEqual(['Main game', 'Related game'])
  expect(host.querySelector('#similar-heading')?.textContent).toBe('Similar games')
  const page = host.querySelector('.tag-page')
  act(() => card().click())
  expect(dialog().open).toBe(true)
  expect(host.querySelector('.tag-page')).toBe(page)
  await act(async () => dialog().querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click())
  await vi.waitFor(() => expect(dialog()).toBeNull())
  expect(location.hash).toBe(tagHref(tag))
  expect(host.querySelector('.tag-page')).toBe(page)
  expect(document.activeElement).toBe(card())
})

it('navigates from a detail tag and closes the project dialog, hiding the empty similar section', async () => {
  history.replaceState(null, '', detailHash)
  await setup()
  const tag = project.tags[0]
  const link = dialog().querySelector<HTMLAnchorElement>('.work-tags a')!
  expect(link.getAttribute('href')).toBe(tagHref(tag))
  await act(async () => link.click())
  await vi.waitFor(() => expect(host.querySelector('.tag-page')).not.toBeNull())
  expect(location.hash).toBe(tagHref(tag))
  expect(dialog()).toBeNull()
  expect(host.querySelector('#similar-heading')).toBeNull()
  expect(host.querySelector('.tag-page .back-link')?.getAttribute('href')).toBe('#/')
})

it("shows only the chosen person's projects and an empty state for others", async () => {
  const other = (await createDidIdentity()).did
  history.replaceState(null, '', `#/u/${other}`)
  await setup()
  expect(host.querySelector('.profile-panel h1')!.textContent).toBe('No name set')
  expect(host.querySelector('.work-grid > li')).toBeNull()
  expect(host.querySelector('.empty-state > p')?.textContent).toBe('No public projects yet.')
  expect(host.querySelector('.empty-state a[href="#/works"]')?.textContent).toBe('See all works')
})

const GROUP_ID = '7c1e3d0a-5b2f-4c8d-9e6a-1f2b3c4d5e6f'
function circle(invited: string[] = [], avatarCid?: string): Map<string, GroupView> {
  const record = { groupId: GROUP_ID, name: 'Sakura Circle', bio: 'A **game** circle.', members: invited, updatedAt: 30, avatarCid } as unknown as GroupRecord
  return new Map([[GROUP_ID, { record, owner: project.fromId, members: [project.fromId], invited, declined: [] }]])
}

it('lets a group owner clear a group avatar inline and keeps member management separate', async () => {
  history.replaceState(null, '', `#/g/${GROUP_ID}`)
  vi.spyOn(thumbnails, 'loadMediaImage').mockResolvedValue('blob:group-avatar')
  const { saveGroup } = await setup('author', () => circle([], 'A'.repeat(32)))
  expect(host.querySelector('.profile-panel a[href$="/edit"]')?.textContent).toBe('Manage members')
  profileEdit('Edit profile image')
  const form = host.querySelector<HTMLFormElement>('.profile-avatar-edit')!
  await vi.waitFor(() => expect(form.querySelector('.avatar-editor img')?.getAttribute('src')).toBe('blob:group-avatar'))
  act(() => [...form.querySelectorAll('button')].find(button => button.textContent === 'Remove image')!.click())
  await act(async () => form.requestSubmit())
  expect(saveGroup).toHaveBeenCalledWith({ name: 'Sakura Circle', bio: 'A **game** circle.', members: [] }, GROUP_ID)
})

it('lets a group owner edit its name and bio inline without losing invited members', async () => {
  history.replaceState(null, '', `#/g/${GROUP_ID}`)
  const invited = (await createDidIdentity()).did
  const avatarCid = 'A'.repeat(32)
  vi.spyOn(thumbnails, 'loadMediaImage').mockResolvedValue('blob:group-avatar')
  const { saveGroup } = await setup('author', () => circle([invited], avatarCid))
  profileEdit('Edit group name')
  const name = host.querySelector<HTMLInputElement>('.profile-panel input')!
  editValue(name, 'New group')
  await act(async () => editKey(name, 'Enter'))
  expect(saveGroup).toHaveBeenCalledWith({ name: 'New group', bio: 'A **game** circle.', members: [invited], avatarCid }, GROUP_ID)
  await vi.waitFor(() => expect(host.querySelector('.profile-panel input')).toBeNull())
  profileEdit('Edit about')
  const bio = host.querySelector<HTMLTextAreaElement>('.profile-bio textarea')!
  editValue(bio, 'New bio')
  await act(async () => editKey(bio, 'Enter', { metaKey: true }))
  await vi.waitFor(() => expect(saveGroup).toHaveBeenCalledWith({ name: 'New group', bio: 'New bio', members: [invited], avatarCid }, GROUP_ID))
})

it('keeps the group edit route for member management only and preserves the profile fields', async () => {
  history.replaceState(null, '', `#/g/${GROUP_ID}/edit`)
  const invited = (await createDidIdentity()).did
  const avatarCid = 'A'.repeat(32)
  const { saveGroup } = await setup('author', () => circle([invited], avatarCid))
  const form = host.querySelector<HTMLFormElement>('.group-form')!
  expect(form.querySelector('h1')?.textContent).toBe('Manage members')
  expect(form.querySelector('.avatar-editor, textarea, input[name="name"]')).toBeNull()
  expect(form.querySelector('.member-picker')).not.toBeNull()
  await act(async () => form.requestSubmit())
  expect(saveGroup).toHaveBeenCalledExactlyOnceWith({ name: 'Sakura Circle', bio: 'A **game** circle.', members: [invited], avatarCid }, GROUP_ID)
})

it('keeps the groups page heading accessible without displaying a redundant title', async () => {
  history.replaceState(null, '', '#/groups')
  await setup('member', () => circle())
  const page = host.querySelector('.groups-page')!
  const heading = page.querySelector('h1.sr-only')!
  expect(heading.textContent).toBe('Groups')
  expect(page.getAttribute('aria-labelledby')).toBe(heading.id)
  expect(host.querySelector('.directory-heading .row-between .back-link')).not.toBeNull()
  expect(host.querySelector('.directory-heading .row-between a[href="#/g/new"]')).not.toBeNull()
  expect(page.querySelector('.group-card h2')!.textContent).toBe('Sakura Circle')
})

it('links a grouped project to its group page and lets an invitee join from there', async () => {
  history.replaceState(null, '', '#/')
  project = await upsert(await createDidIdentity(), { title: 'Train timetable', groupId: GROUP_ID })
  projects = new Map([[PROJECT_ID, project]])
  const { setGroupMembership } = await setup('member', self => circle([self]))
  expect(accountButton().querySelector('.nav-dot')).not.toBeNull()
  openAccountMenu()
  const nav = host.querySelector<HTMLAnchorElement>('.nav-groups')!
  expect(nav.querySelector('.nav-dot')).not.toBeNull()
  const link = host.querySelector<HTMLAnchorElement>('.work-meta .group-link')!
  expect(link.textContent).toBe('Sakura Circle')
  await act(async () => {
    location.hash = link.getAttribute('href')!
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  const panel = host.querySelector<HTMLElement>('.profile-panel')!
  expect(panel.querySelector('h1')!.textContent).toBe('Sakura Circle')
  expect(panel.querySelector('.profile-bio strong')!.textContent).toBe('game')
  expect([...panel.querySelectorAll('.member-list > li')].map(item => item.textContent)).toEqual(['Team SakuraOwner', expect.stringContaining('Invited')])
  expect(host.querySelectorAll('.work-grid > li')).toHaveLength(1)
  const join = [...panel.querySelectorAll('button')].find(button => button.textContent === 'Join')!
  await act(async () => join.click())
  expect(setGroupMembership).toHaveBeenCalledWith(GROUP_ID, true)
})

it('marks the admin menu while approval requests are pending and clears it once handled', async () => {
  const { setRequests } = await setup('admin')
  const trigger = accountButton()
  expect(trigger.querySelector('.nav-dot')).toBeNull()
  expect(trigger.getAttribute('aria-label')).toBe('Account menu')
  setRequests([{ signature: 'dummy-request' }, { signature: 'dummy-request-2' }])
  expect(trigger.querySelector('.nav-dot')).not.toBeNull()
  expect(trigger.getAttribute('aria-label')).toBe('Account menu · 2 pending requests')
  openAccountMenu()
  const admin = accountMenu().querySelector<HTMLAnchorElement>('a[href="#/admin"]')!
  expect(admin.querySelector('.nav-dot')).not.toBeNull()
  expect(admin.getAttribute('aria-label')).toBe('Manage approvals · 2 pending requests')
  setRequests([])
  expect(trigger.querySelector('.nav-dot')).toBeNull()
  expect(admin.querySelector('.nav-dot')).toBeNull()
  expect(admin.getAttribute('aria-label')).toBe('Manage approvals')
})

it.each(['member', 'public'] as const)('never shows pending approval requests to a %s viewer', async viewer => {
  const { setRequests } = await setup(viewer)
  setRequests([{ signature: 'dummy-request' }])
  expect(accountButton().querySelector('.nav-dot')).toBeNull()
  expect(accountButton().getAttribute('aria-label')).toBe('Account menu')
  openAccountMenu()
  expect(accountMenu().querySelector('a[href="#/admin"]')).toBeNull()
  expect(accountMenu().querySelector('.nav-dot')).toBeNull()
})

it('hides pending invitations from other viewers and shows a missing group', async () => {
  history.replaceState(null, '', `#/g/${GROUP_ID}`)
  await setup('public', () => circle([project.fromId.replace(/.$/, 'x')]))
  expect(host.querySelector('.profile-panel .inline-edit-trigger')).toBeNull()
  expect(host.querySelectorAll('.member-list > li')).toHaveLength(1)
  expect(host.querySelector('.membership-actions')).toBeNull()
  expect(host.querySelector('.nav-dot')).toBeNull()
  await act(async () => {
    location.hash = '#/g/00000000-0000-4000-8000-000000000000'
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  expect(host.querySelector('.empty-state')!.textContent).toContain('Group not found.')
})

function stubPlazaCanvas() {
  const drawing = {
    clearRect: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), save: vi.fn(),
    clip: vi.fn(), fillRect: vi.fn(), fillText: vi.fn(), drawImage: vi.fn(), restore: vi.fn(),
  }
  const webgl = {} as WebGL2RenderingContext
  const canvasPrototype: { getContext(kind: string): RenderingContext | null } = HTMLCanvasElement.prototype
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.spyOn(canvasPrototype, 'getContext').mockImplementation(kind => {
    if (kind === 'webgl2') return webgl
    if (kind === '2d') return drawing as unknown as CanvasRenderingContext2D
    return null
  })
  renderPlaza.mockClear()
  disposePlazaRenderer.mockClear()
  return drawing
}

function expectPlazaFallback() {
  expect(host.querySelector('.plaza-message[role="status"]')?.textContent).toContain('The plaza’s 3D view is unavailable.')
  expect(host.querySelector<HTMLCanvasElement>('.plaza-canvas')?.hidden).toBe(true)
  expect(host.querySelector('.plaza-canvas')?.hasAttribute('aria-label')).toBe(false)
  expect(host.querySelector('.plaza-zoom, .plaza-toolbar .info-hint, .plaza-label')).toBeNull()
}

async function openPlazaProfile(link: HTMLAnchorElement) {
  expect(link.getAttribute('href')).toBe(`#/u/${project.fromId}`)
  expect(link.tabIndex).toBe(0)
  link.focus()
  expect(document.activeElement).toBe(link)
  // Happy DOM does not generate the native link activation click from Enter.
  act(() => link.click())
  await vi.waitFor(() => expect(host.querySelector('.profile-panel h1')?.textContent).toContain('Team Sakura'))
}

it('opens a participant profile from the plaza list when WebGL2 is unavailable', async () => {
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  history.replaceState(null, '', '#/')
  await setup('author')
  const entrance = host.querySelector<HTMLAnchorElement>('.garden-page a[href="#/plaza"]')!
  expect(entrance.textContent).toBe('Enter plaza')
  act(() => {
    history.pushState(null, '', entrance.hash)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  expect(host.querySelector('.plaza-message')?.textContent).toBe('Preparing the plaza…')
  await vi.waitFor(expectPlazaFallback)
  expect(getContext).toHaveBeenCalledWith('webgl2', expect.any(Object))
  expect(host.querySelector('.plaza-message')?.textContent).toContain('You can open profiles from the participant list.')
  const link = host.querySelector<HTMLAnchorElement>('.plaza-fallback .garden-member-card')!
  expect(link.querySelector('.garden-member-name')?.textContent).toBe('Team Sakura')
  await openPlazaProfile(link)
})

it('shows the plaza empty state and an exit when WebGL2 is unavailable and there are no participants', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  history.replaceState(null, '', '#/plaza')
  await setup()
  await vi.waitFor(expectPlazaFallback)
  expect(host.querySelector('.plaza-empty')?.textContent).toBe('Friends will gather here soon.')
  expect(host.querySelector('.plaza-fallback ul')).toBeNull()
  act(() => host.querySelector<HTMLAnchorElement>('.plaza-back')!.click())
  await vi.waitFor(() => expect(host.querySelector('.garden-hero')).toBeTruthy())
})

it('links to the works catalog when the plaza renderer constructor throws', async () => {
  stubPlazaCanvas()
  constructPlazaRenderer.mockImplementationOnce(() => { throw new Error('Renderer unavailable') })
  history.replaceState(null, '', '#/plaza')
  await setup()
  await vi.waitFor(expectPlazaFallback)
  const link = host.querySelector<HTMLAnchorElement>('.plaza-fallback a[href="#/works"]')!
  expect(link.textContent).toBe('See all works')
  act(() => link.click())
  await vi.waitFor(() => expect(host.querySelector('.works-filters')).toBeTruthy())
})

it('skips the page entrance animation in both directions between the garden and plaza', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  history.replaceState(null, '', '#/')
  await setup()
  const skipsEntrance = () => host.querySelector('.route-view')!.classList.contains('route-view--garden-plaza')
  expect(skipsEntrance()).toBe(false)

  act(() => host.querySelector<HTMLAnchorElement>('.garden-page a[href="#/plaza"]')!.click())
  await vi.waitFor(expectPlazaFallback)
  expect(skipsEntrance()).toBe(true)

  act(() => host.querySelector<HTMLAnchorElement>('.plaza-back')!.click())
  await vi.waitFor(() => expect(host.querySelector('.garden-hero')).toBeTruthy())
  expect(skipsEntrance()).toBe(true)
})

it('switches to participant links and recovers focus after the active WebGL2 context is lost', async () => {
  stubPlazaCanvas()
  history.replaceState(null, '', '#/plaza')
  await setup('author')
  const canvas = host.querySelector<HTMLCanvasElement>('.plaza-canvas')!
  await vi.waitFor(() => expect(canvas.tabIndex).toBe(0))
  expect(renderPlaza).toHaveBeenCalled()
  expect(host.querySelector('.plaza-zoom')).not.toBeNull()
  canvas.focus()
  expect(document.activeElement).toBe(canvas)

  const lost = new Event('webglcontextlost', { cancelable: true })
  act(() => { canvas.dispatchEvent(lost) })

  expect(lost.defaultPrevented).toBe(true)
  expect(disposePlazaRenderer).toHaveBeenCalledOnce()
  expectPlazaFallback()
  expect(document.activeElement).toBe(host.querySelector('.plaza-fallback [role="status"]'))
  await openPlazaProfile(host.querySelector<HTMLAnchorElement>('.plaza-fallback .garden-member-card')!)
})

it.each(['profile image', 'initials'])('keeps the %s and profile link when a VRM fails to load', async fallback => {
  const drawing = stubPlazaCanvas()
  const download = vi.spyOn(mistClient, 'getBlob').mockRejectedValue(new Error('Avatar unavailable'))
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const cid = fallback === 'profile image' ? 'A'.repeat(32) : undefined
  if (cid) {
    vi.spyOn(profileBackend, 'loadLegacyProfileImage').mockResolvedValue('blob:avatar')
    vi.spyOn(HTMLImageElement.prototype, 'decode').mockResolvedValue()
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(256)
    vi.spyOn(HTMLImageElement.prototype, 'naturalHeight', 'get').mockReturnValue(256)
  }
  history.replaceState(null, '', '#/plaza')
  await setup('author', undefined, cid, undefined, sealedRef('model'))
  await vi.waitFor(() => expect(warning).toHaveBeenCalledWith('Plaza avatar unavailable'))
  expect(download).toHaveBeenCalledWith('model')
  if (cid) await vi.waitFor(() => expect(drawing.drawImage).toHaveBeenCalledWith(expect.any(HTMLImageElement), 0, 0, 256, 256))
  else expect(drawing.fillText).toHaveBeenCalledWith('Te', 128, 132, 180)
  expect(renderPlaza.mock.lastCall?.[0].children.find(child => child.type === 'Sprite')?.visible).toBe(true)
  expect(host.querySelector('.plaza-fallback')).toBeNull()
  const label = host.querySelector<HTMLButtonElement>('.plaza-label')!
  expect(label.hidden).toBe(false)
  act(() => label.click())
  const memberCard = host.querySelector('.plaza-member-card')!
  expect(memberCard.getAttribute('aria-label')).toBe('Team Sakura')
  await openPlazaProfile(memberCard.querySelector<HTMLAnchorElement>('a.button')!)
})

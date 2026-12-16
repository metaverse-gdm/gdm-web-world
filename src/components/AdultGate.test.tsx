import { render } from 'preact'
import type { ComponentChildren } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageContext } from '../i18n'
import type { Language } from '../i18n'
import { confirmAdultAge, readAdultSettings, revokeAdultAge } from '../lib/adultContent'
import { resolvePreviewImage, resolveScreenshot } from '../lib/linkPreview'
import type { Runtime } from '../lib/runtime'
import { loadMediaImage, loadThumbnail } from '../lib/thumbnails'
import type { ProjectFields } from '../lib/wires'
import { deriveCatalog } from '../lib/catalogStore'
import { identities, upsert } from '../test/fixtures'
import { AdultSettingsPanel } from './AdultGate'
import { CatalogPage } from './Catalog'
import { ProjectCardView } from './ProjectCard'
import { ProjectDetailBody } from './ProjectDetail'

vi.mock('../lib/thumbnails', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/thumbnails')>(), loadMediaImage: vi.fn(), loadThumbnail: vi.fn(),
}))
vi.mock('../lib/linkPreview', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/linkPreview')>(), resolvePreviewImage: vi.fn(), resolveScreenshot: vi.fn(),
}))

const cid = 'a'.repeat(32)
const base: ProjectFields = {
  title: 'Game', summary: 'Summary', description: '', tags: [], url: 'https://example.com/',
  media: [{ cid }, { url: 'https://img.example/b.png' }, { url: 'https://example.com/clip.mp4' }],
}
const adultWork: ProjectFields = { ...base, contentRating: 'adult' }
const key = 'gdm-world:adult-content:v1'
let host: HTMLDivElement

beforeEach(() => {
  localStorage.removeItem(key)
  host = document.body.appendChild(document.createElement('div'))
  // Lazy thumbnails see their element at once; the grid's centered-card observer stays idle.
  vi.stubGlobal('IntersectionObserver', class {
    private readonly callback: IntersectionObserverCallback
    private readonly centered: boolean
    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      this.callback = callback
      this.centered = Array.isArray(options?.threshold)
    }
    observe(target: Element) {
      if (!this.centered) this.callback([{ isIntersecting: true, intersectionRatio: 1, target } as unknown as IntersectionObserverEntry], this as unknown as IntersectionObserver)
    }
    unobserve() {}
    disconnect() {}
    takeRecords() { return [] }
  })
  vi.mocked(loadMediaImage).mockResolvedValue('blob:media')
  vi.mocked(loadThumbnail).mockResolvedValue('blob:thumb')
  vi.mocked(resolvePreviewImage).mockResolvedValue('https://img.example/og.png')
  vi.mocked(resolveScreenshot).mockResolvedValue('https://img.example/shot.png')
})
afterEach(() => {
  act(() => render(null, host))
  host.remove()
  localStorage.removeItem(key)
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

const draw = (node: ComponentChildren, language: Language = 'en') =>
  act(() => render(<LanguageContext.Provider value={language}>{node}</LanguageContext.Provider>, host))
const card = (fields: ProjectFields) => <ProjectCardView fields={fields} projectId="project" updatedAt={25} authorDid="author" authorName="Circle" />
const detail = (fields: ProjectFields) => <ProjectDetailBody fields={fields} updatedAt={25} authorDid="author" authorName="Circle" />
const noMediaRequested = () => {
  expect(loadMediaImage).not.toHaveBeenCalled()
  expect(loadThumbnail).not.toHaveBeenCalled()
  expect(resolvePreviewImage).not.toHaveBeenCalled()
  expect(resolveScreenshot).not.toHaveBeenCalled()
}

describe('before the viewer has declared their age', () => {
  it('shows a labelled stand-in on cards and requests no image, preview or screenshot', async () => {
    draw(card({ ...adultWork, thumbnailCid: cid, thumbnailUrl: undefined }))
    await act(async () => { await Promise.resolve() })
    expect(host.querySelector('.adult-cover')).not.toBeNull()
    expect(host.querySelector('.adult-badge')?.textContent).toBe('Adult')
    expect(host.querySelector('img, video, iframe')).toBeNull()
    noMediaRequested()
  })

  it('does not even look up a page preview for a work without media', async () => {
    draw(card({ ...adultWork, media: undefined }))
    await act(async () => { await Promise.resolve() })
    expect(host.querySelector('img')).toBeNull()
    noMediaRequested()
  })

  it('keeps the gallery, cover and videos off the detail view and offers the age check', async () => {
    draw(detail(adultWork))
    await act(async () => { await Promise.resolve() })
    expect(host.querySelector('.media-gallery')).toBeNull()
    expect(host.querySelector('img, video, iframe')).toBeNull()
    expect(host.querySelector('.adult-cover strong')?.textContent).toBe('Adult work')
    expect(host.querySelector('.adult-cover button')?.textContent).toBe('Confirm my age to show')
    expect(host.querySelector('.adult-badge')).not.toBeNull()
    // The text of the work is still readable.
    expect(host.textContent).toContain('Summary')
    noMediaRequested()
  })

  it('also withholds a legacy cover and a work that only has a page URL', async () => {
    draw(detail({ ...adultWork, media: undefined, thumbnailUrl: 'https://img.example/legacy.png' }))
    await act(async () => { await Promise.resolve() })
    expect(host.querySelector('img')).toBeNull()
    draw(detail({ ...adultWork, media: undefined, url: 'https://example.com/' }))
    await act(async () => { await Promise.resolve() })
    expect(host.querySelector('img')).toBeNull()
    noMediaRequested()
  })

  it('stays blocked when a mode was stored without a declaration', async () => {
    localStorage.setItem(key, JSON.stringify({ confirmed: false, mode: 'show' }))
    draw(card(adultWork))
    await act(async () => { await Promise.resolve() })
    expect(host.querySelector('.adult-cover')).not.toBeNull()
    noMediaRequested()
  })

  it('still loads media for all-ages works, with or without a rating field', async () => {
    draw(card(base))
    await vi.waitFor(() => expect(host.querySelector('img')?.getAttribute('src')).toBe('blob:media'))
    expect(host.querySelector('.adult-cover, .adult-badge')).toBeNull()
    expect(loadMediaImage).toHaveBeenCalledExactlyOnceWith(cid)
    draw(card({ ...base, contentRating: 'future' } as unknown as ProjectFields))
    expect(host.querySelector('.adult-cover')).toBeNull()
  })
})

describe('after the viewer has declared their age', () => {
  it.each(['blur', 'show'] as const)('uses a labelled placeholder for adult card images in %s mode', async mode => {
    confirmAdultAge(mode)
    draw(card(adultWork))
    await act(async () => { await Promise.resolve() })
    expect(host.querySelector('img, video, iframe')).toBeNull()
    expect(host.querySelector('.adult-cover')).not.toBeNull()
    expect(host.querySelector('.adult-badge')).not.toBeNull()
    noMediaRequested()
  })

  it('loads media in show mode on the detail view and skips automatic link previews', async () => {
    confirmAdultAge('show')
    draw(detail(adultWork))
    await vi.waitFor(() => expect(host.querySelector('img')?.getAttribute('src')).toBe('blob:media'))
    expect(host.querySelector('.adult-blur')).toBeNull()
    expect(host.querySelector('.adult-badge')).not.toBeNull()
    draw(detail({ ...adultWork, media: undefined }))
    await act(async () => { await Promise.resolve() })
    expect(host.querySelector('img')).toBeNull()
    draw(detail({ ...adultWork, media: [{ url: 'https://vimeo.com/12345' }] }))
    await act(async () => { await Promise.resolve() })
    expect(host.querySelector('.media-gallery-play')).not.toBeNull()
    expect(resolvePreviewImage).not.toHaveBeenCalled()
    expect(resolveScreenshot).not.toHaveBeenCalled()
  })

  it('blurs the gallery in blur mode', async () => {
    confirmAdultAge('blur')
    draw(detail(adultWork))
    await vi.waitFor(() => expect(host.querySelector('.media-gallery.adult-blur img')).not.toBeNull())
    expect(host.querySelector('.adult-blur-note')).not.toBeNull()
    expect(resolvePreviewImage).not.toHaveBeenCalled()
  })

  it('returns to the stand-in as soon as the declaration is withdrawn', async () => {
    confirmAdultAge('show')
    draw(detail(adultWork))
    await vi.waitFor(() => expect(host.querySelector('.media-gallery')).not.toBeNull())
    act(() => revokeAdultAge())
    expect(host.querySelector('.media-gallery')).toBeNull()
    expect(host.querySelector('.adult-cover')).not.toBeNull()
  })
})

describe('lists per setting', () => {
  function runtime() {
    return {
      retryConnection: vi.fn(), getNetwork: () => ({ status: 'joined', peers: 1 }), getSelf: () => ({ id: 'viewer' }),
      subscribe: () => () => {},
      getCatalog: () => ({ profiles: new Map(), roles: new Map() }), displayNameFor: () => 'Author', getProjectReactions: () => [],
      preferences: { get: () => ({}), getFavorites: () => new Set() },
      scopeVault: { restoreNow: vi.fn(), getView: () => ({ status: 'upToDate' }), subscribe: () => () => {} },
    } as unknown as Runtime
  }
  async function projects() {
    const [author] = await identities()
    const all = await upsert(author, { projectId: crypto.randomUUID(), title: 'Everyday', media: [{ cid }] })
    const adult = await upsert(author, { projectId: crypto.randomUUID(), title: 'Mature', media: [{ cid: 'b'.repeat(32) }], contentRating: 'adult' })
    return deriveCatalog([all, adult], [author.did], Date.now()).projects
  }
  const titles = () => [...host.querySelectorAll('.work-title')].map(title => title.textContent)

  it('hides adult works by default and lists them with a labelled placeholder in both display modes', async () => {
    const map = await projects()
    draw(<CatalogPage runtime={runtime()} projects={map} groupFor={() => undefined} trackProject={() => {}} impressionsActive={false} />)
    await act(async () => { await Promise.resolve() })
    expect(titles()).toEqual(['Everyday'])
    expect(loadMediaImage).not.toHaveBeenCalledWith('b'.repeat(32))

    act(() => confirmAdultAge('blur'))
    expect(titles().sort()).toEqual(['Everyday', 'Mature'])
    expect(host.querySelectorAll('.adult-cover')).toHaveLength(1)

    act(() => confirmAdultAge('show'))
    expect(titles().sort()).toEqual(['Everyday', 'Mature'])
    expect(host.querySelectorAll('.adult-cover')).toHaveLength(1)
    await vi.waitFor(() => expect(host.querySelectorAll('.thumbnail img')).toHaveLength(1))
    expect(loadMediaImage).not.toHaveBeenCalledWith('b'.repeat(32))

    act(() => revokeAdultAge())
    expect(titles()).toEqual(['Everyday'])
  })
})

describe('settings', () => {
  it('explains the default, then shows the declaration and withdraws it', () => {
    const mode = () => host.querySelector('[role="combobox"]')?.textContent
    const revokeButton = () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Withdraw age confirmation')
    draw(<AdultSettingsPanel />)
    expect(mode()).toContain('Do not show (default)')
    expect(host.textContent).toContain('No age declaration yet')
    expect(revokeButton()).toBeUndefined()
    act(() => confirmAdultAge('blur'))
    expect(mode()).toContain('Show blurred')
    expect(host.textContent).toContain('You have declared on this device that you are 18 or older.')
    act(() => revokeButton()!.click())
    expect(readAdultSettings()).toEqual({ confirmed: false, mode: 'hide' })
    expect(mode()).toContain('Do not show (default)')
    expect(host.textContent).toContain('No age declaration yet')
  })

  it('is available in every language', () => {
    for (const [language, text] of [['ja', '表示しない (既定)'], ['en', 'Do not show (default)'], ['zh', '不显示（默认）']] as const) {
      draw(<AdultSettingsPanel />, language)
      expect(host.querySelector('[role="combobox"]')?.textContent).toContain(text)
    }
  })
})

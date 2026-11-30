import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanguageContext, languages, messages } from '../i18n'
import type { ProjectFields } from '../lib/wires'
import { ProjectCardView } from './ProjectCard'
import { ProjectDetailBody } from './ProjectDetail'
import { ProjectPreviewDialog } from './ProjectPreview'
import { ToastContext } from './Toast'
import { reducedMotionQuery } from '../styles/motion'

const t = messages.en
const imageUrl = 'https://example.com/train.png'
const fields: ProjectFields = {
  title: 'Train timetable', summary: 'A railway simulation', description: 'Drive a **train**.',
  lang: 'en', tags: ['simulation'],
  media: [{ url: imageUrl }],
}
const updatedAt = Date.UTC(2026, 10, 28)
const authorDid = 'did:key:preview-author'
const authorName = 'Team Sakura'
let host: HTMLDivElement
let opener: HTMLButtonElement
const dialog = () => host.querySelector<HTMLDialogElement>('.project-preview')!
const tab = (name: string) => [...dialog().querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(button => button.textContent === name)!
const closeButton = () => dialog().querySelector<HTMLButtonElement>(`button[aria-label="${t.close}"]`)!

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'))
  opener = document.body.appendChild(document.createElement('button'))
  opener.focus()
})

afterEach(() => {
  act(() => render(null, host))
  host.remove()
  opener.remove()
})

function setup(draft = fields) {
  const onClose = vi.fn()
  act(() => render(<LanguageContext.Provider value="en">
    <ProjectPreviewDialog fields={draft} updatedAt={updatedAt} authorDid={authorDid} authorName={authorName} onClose={onClose} />
  </LanguageContext.Provider>, host))
  return onClose
}

it('opens the detail preview with the real detail layout, metadata, tags, gallery and Markdown', () => {
  setup()
  expect(dialog().open).toBe(true)
  expect(document.getElementById(dialog().getAttribute('aria-labelledby')!)?.textContent).toBe(t.previewTitle)
  expect(dialog().textContent).toContain(t.previewNotice)
  expect(tab(t.previewDetail).getAttribute('aria-selected')).toBe('true')
  expect(dialog().querySelector('.detail-heading h1')?.textContent).toBe(fields.title)
  expect(dialog().querySelector('.lead')?.textContent).toBe(fields.summary)
  expect(dialog().querySelector('.work-tags li')?.textContent).toBe(fields.tags[0])
  expect(dialog().querySelector('.project-meta time')?.textContent).toBe('2026.11.28')
  expect(dialog().querySelector('.project-meta .author-link')?.textContent).toBe(authorName)
  expect(dialog().querySelector('.project-meta a')).toBeNull()
  expect(dialog().querySelector('.media-gallery-stage img')?.getAttribute('src')).toBe(imageUrl)
  expect(dialog().querySelector('.description strong')?.textContent).toBe('train')
  expect(dialog().querySelector('.detail-panel .actions a')).toBeNull()
  expect(dialog().querySelector('.work-card')).toBeNull()
})

it('uses the localized untitled fallback for either view', () => {
  setup({ ...fields, title: '  ' })
  expect(dialog().querySelector('.detail-heading h1')?.textContent).toBe(t.previewUntitled)
  act(() => tab(t.previewCard).click())
  expect(dialog().querySelector('.work-card h2')?.textContent).toBe(t.previewUntitled)
})

it.each([false, true])('does not show a play link or site preview without a URL (preview: %s)', preview => {
  const data = { fields: { ...fields, media: undefined }, updatedAt, authorDid, authorName, preview }
  act(() => render(<><ProjectDetailBody {...data} />
    <ProjectCardView {...data} projectId="project" /></>, host))
  expect(host.querySelector('a.button')).toBeNull()
  expect(host.querySelector('.detail-panel .actions, .work-actions, .mistl-note')).toBeNull()
  expect(host.querySelector('.detail-panel .thumbnail, .work-card img')).toBeNull()
  expect(host.querySelector('.work-card .image-fallback')?.textContent).toBe('T')
  expect(host.querySelector('.detail-heading h1')?.textContent).toBe(fields.title)
})

it('retains repository links when the project URL is absent', () => {
  const repoUrl = 'https://example.com/repo'
  const data = { fields: { ...fields, repoUrl }, updatedAt, authorDid, authorName }
  act(() => render(<><ProjectDetailBody {...data} /><ProjectCardView {...data} /></>, host))
  const links = [...host.querySelectorAll<HTMLAnchorElement>('a.button')]
  expect(links.map(link => link.getAttribute('href'))).toEqual([repoUrl, repoUrl])
  expect(host.querySelector('.mistl-note')).toBeNull()
})

it('switches between the real catalog card and the detail view without linking the draft to a route', () => {
  setup()
  act(() => tab(t.previewCard).click())
  expect(tab(t.previewCard).getAttribute('aria-selected')).toBe('true')
  expect(tab(t.previewDetail).getAttribute('aria-selected')).toBe('false')
  expect(dialog().querySelector('.detail-panel')).toBeNull()
  const card = dialog().querySelector('.work-card')!
  expect(card.querySelector('h2')?.textContent).toBe(fields.title)
  expect(card.querySelector('h2 a')).toBeNull()
  expect(card.querySelector('.work-description')?.textContent).toBe(fields.summary)
  expect(card.querySelector('.work-tags li')?.textContent).toBe(fields.tags[0])
  expect(card.querySelector('.thumbnail')).not.toBeNull()
  expect(card.querySelector('.work-meta a')).toBeNull()
  act(() => tab(t.previewDetail).click())
  expect(dialog().querySelector('.detail-heading h1')?.textContent).toBe(fields.title)
  expect(dialog().querySelector('.work-card')).toBeNull()
})

it('previews author captions in the card and BGM through an explicit detail play button', () => {
  const matchMedia = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation(query => {
    const media = matchMedia(query)
    if (query === reducedMotionQuery) vi.spyOn(media, 'matches', 'get').mockReturnValue(true)
    return media
  })
  vi.useFakeTimers()
  try {
    setup({ ...fields, highlights: ['Magic railway'], bgmUrl: 'https://example.com/song.mp3' })
    expect(dialog().querySelector('[aria-label="Preview BGM"]')).not.toBeNull()
    act(() => tab(t.previewCard).click())
    act(() => { vi.advanceTimersByTime(600) })
    expect(dialog().querySelector('.review-caption')?.textContent).toBe('Magic railway')
    expect(dialog().querySelector('[aria-label="Preview BGM"]')).toBeNull()
  } finally {
    act(() => render(null, host))
    vi.useRealTimers()
    vi.restoreAllMocks()
  }
})

it('switches and focuses tabs using the keyboard', () => {
  setup()
  const detailTab = tab(t.previewDetail)
  const cardTab = tab(t.previewCard)
  detailTab.focus()
  act(() => { detailTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })) })
  expect(cardTab.getAttribute('aria-selected')).toBe('true')
  expect(document.activeElement).toBe(cardTab)
  act(() => { cardTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true })) })
  expect(detailTab.getAttribute('aria-selected')).toBe('true')
  expect(document.activeElement).toBe(detailTab)
})

it('uses the interface language translation in the same way as the published views', () => {
  setup({ ...fields, lang: 'ja', title: '電車', translations: { en: { title: 'Translated title', summary: 'Translated summary', description: '' } } })
  expect(dialog().querySelector('.detail-heading h1')?.textContent).toBe('Translated title')
  expect(dialog().querySelector('.lead')?.textContent).toBe('Translated summary')
  act(() => tab(t.previewCard).click())
  expect(dialog().querySelector('.work-card h2')?.textContent).toBe('Translated title')
})

it('keeps valid external links but never tracks previews, even if a callback is supplied', () => {
  const onOpen = vi.fn()
  const draft = { ...fields, url: 'https://example.com/about', gameUrl: 'https://example.com/play', repoUrl: 'https://example.com/repo' }
  const data = { fields: draft, updatedAt, authorDid, authorName, preview: true }
  act(() => render(<><ProjectDetailBody {...data} onOpenProject={onOpen} />
    <ProjectCardView {...data} projectId="draft" onOpen={onOpen} /></>, host))
  const links = [...host.querySelectorAll<HTMLAnchorElement>('a.button')]
  expect(links.map(link => link.getAttribute('href'))).toEqual([draft.gameUrl, draft.url, draft.repoUrl, draft.gameUrl, draft.url, draft.repoUrl])
  expect(links.every(link => link.target === '_blank')).toBe(true)
  const playLinks = links.filter(link => link.getAttribute('href') === draft.gameUrl)
  expect(playLinks).toHaveLength(2)
  expect(playLinks.every(link => link.matches('.project-play-link.primary'))).toBe(true)
  // The detail view retains the external-link indicator; the card omits it
  // from both Play and the neighboring official-page button.
  expect(playLinks.map(link => link.querySelectorAll('svg').length)).toEqual([2, 1])
  expect(links.filter(link => link.getAttribute('href') === draft.url).map(link => link.querySelectorAll('svg').length)).toEqual([1, 0])
  for (const link of playLinks) {
    expect(link.hasAttribute('inert')).toBe(true)
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    act(() => { link.dispatchEvent(click) })
    expect(click.defaultPrevented).toBe(true)
  }
  expect(host.querySelector('.work-play')).toBeNull()
  expect(host.querySelector('.card-title')).toBeNull()
  // Let link handlers run first, without actually navigating to the test URLs.
  host.addEventListener('click', event => event.preventDefault())
  act(() => {
    for (const link of links) link.click()
  })
  expect(onOpen).not.toHaveBeenCalled()
})

it('keeps the mistl-specific action instead of Play for mistl game URLs', () => {
  const gameUrl = 'http://abcdefghijklmnopqrstuvwxyz234567.localhost:8080/'
  const data = { fields: { ...fields, gameUrl }, updatedAt, authorDid, authorName }
  act(() => render(<LanguageContext.Provider value="en"><ProjectDetailBody {...data} /><ProjectCardView {...data} /></LanguageContext.Provider>, host))
  const links = [...host.querySelectorAll<HTMLAnchorElement>('a.button.primary')]
  expect(links).toHaveLength(2)
  for (const link of links) {
    expect(link.getAttribute('href')).toBe(gameUrl)
    expect(link.target).toBe('_blank')
    expect(link.textContent).toBe(t.playWithMistl + t.opensInNewTab)
  }
  expect(host.querySelector('.work-play')).toBeNull()
})

it('closes with the close button and restores focus to the opener', () => {
  const onClose = setup()
  expect(document.activeElement).toBe(closeButton())
  act(() => closeButton().click())
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(dialog().open).toBe(false)
  expect(document.activeElement).toBe(opener)
})

it('closes on the native Escape cancel event and restores focus', () => {
  const onClose = setup()
  const cancel = new Event('cancel', { cancelable: true })
  act(() => { dialog().dispatchEvent(cancel) })
  expect(cancel.defaultPrevented).toBe(true)
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(dialog().open).toBe(false)
  expect(document.activeElement).toBe(opener)
})

it('closes on a backdrop press, but not a click or drag originating in the panel', () => {
  const onClose = setup()
  const panel = dialog().querySelector<HTMLElement>('.project-dialog-panel')!
  const press = (target: HTMLElement) => target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  act(() => {
    press(panel)
    panel.click()
    press(panel)
    dialog().click()
  })
  expect(dialog().open).toBe(true)
  expect(onClose).not.toHaveBeenCalled()
  act(() => {
    press(dialog())
    dialog().click()
  })
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(dialog().open).toBe(false)
})

it.each(languages)('shows the recruiting badge, translated roles, Markdown and a contact link in %s', language => {
  const labels = messages[language].recruitment
  const contact = 'https://example.com/apply'
  const data = { fields: { ...fields, recruitment: { roles: ['programmer', 'writer', 'Animator', 'その他担当', 'constructor', 'other'], description: '**Join us**', contact } }, updatedAt, authorDid, authorName }
  act(() => render(<LanguageContext.Provider value={language}><ProjectDetailBody {...data} /><ProjectCardView {...data} /></LanguageContext.Provider>, host))
  expect(host.querySelector('.work-card .recruitment-badge')?.textContent).toBe(labels.active)
  expect([...host.querySelectorAll('.recruitment-details .work-tags li')].map(li => li.textContent)).toEqual([labels.roleNames.programmer, labels.roleNames.writer, 'Animator', 'その他担当', 'constructor', labels.roleNames.other])
  expect(host.querySelector('.recruitment-description strong')?.textContent).toBe('Join us')
  const link = host.querySelector<HTMLAnchorElement>('.recruitment-details a.button')!
  expect(link.getAttribute('href')).toBe(contact)
  expect(link.textContent).toContain(labels.apply)
  expect(link.target).toBe('_blank')
  expect(link.rel).toBe('noopener noreferrer')
})

it.each(['team@example.com', 'javascript:alert(1)'])('renders non-HTTP contact as plain text, not a link (%s)', contact => {
  const data = { fields: { ...fields, recruitment: { roles: [], description: '', contact } }, updatedAt, authorDid, authorName }
  act(() => render(<ProjectDetailBody {...data} />, host))
  expect(host.querySelector('.recruitment-contact bdi')?.textContent).toBe(contact)
  expect(host.querySelector('.recruitment-details a')).toBeNull()
  expect(host.querySelector('.recruitment-contact button')).not.toBeNull()
})

it('copies a text contact without opening a URL and reports success', async () => {
  const contact = 'team@example.com'
  const data = { fields: { ...fields, recruitment: { roles: [], description: '', contact } }, updatedAt, authorDid, authorName }
  const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
  const showToast = vi.fn()
  try {
    act(() => render(<LanguageContext.Provider value="en"><ToastContext.Provider value={showToast}>
      <ProjectDetailBody {...data} />
    </ToastContext.Provider></LanguageContext.Provider>, host))
    await act(async () => host.querySelector<HTMLButtonElement>('.recruitment-contact button')!.click())
    expect(writeText).toHaveBeenCalledExactlyOnceWith(contact)
    expect(showToast).toHaveBeenCalledExactlyOnceWith({ message: t.copied, kind: 'status' })
  } finally { writeText.mockRestore() }
})

it('renders legacy projects with no recruitment UI', () => {
  const data = { fields, updatedAt, authorDid, authorName }
  act(() => render(<><ProjectDetailBody {...data} /><ProjectCardView {...data} /></>, host))
  expect(host.querySelector('.recruitment-details')).toBeNull()
  expect(host.querySelector('.recruitment-badge')).toBeNull()
})

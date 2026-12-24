import { render } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanguageContext, languages, messages } from '../i18n'
import type { Language } from '../i18n'
import { emptyLlmConfig, saveLlmConfig } from '@tik-choco/mistai/llm-config'
import { createLocalPreferences, emptyDraft } from '../lib/localPreferences'
import type { Draft } from '../lib/localPreferences'
import { readAdultSettings } from '../lib/adultContent'
import type { Runtime } from '../lib/runtime'
import type { ProjectRecord } from '../lib/wires'
import { LIMITS } from '../lib/wires'
import { PROJECT_ID, projectFields } from '../test/fixtures'
import { ApprovalPrompt, ProjectForm } from './ProjectForm'
import { translateProjectText } from '../lib/ai/translate'
import { generateHighlights } from '../lib/ai/highlights'
import { loadMediaImage, saveMediaImage, saveThumbnail } from '../lib/thumbnails'
import { resolvePreviewImage } from '../lib/linkPreview'

vi.mock('../lib/ai/translate', () => ({ translateProjectText: vi.fn() }))
vi.mock('../lib/ai/highlights', () => ({ generateHighlights: vi.fn() }))
vi.mock('../lib/thumbnails', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/thumbnails')>(),
  saveMediaImage: vi.fn(), loadMediaImage: vi.fn(async () => 'blob:gallery-preview'),
  saveThumbnail: vi.fn(), loadThumbnail: vi.fn(async () => 'blob:small-preview'),
}))
vi.mock('../lib/linkPreview', () => ({ resolvePreviewImage: vi.fn(), resolveScreenshot: vi.fn() }))

let host: HTMLDivElement
beforeEach(() => {
  localStorage.clear()
  vi.mocked(translateProjectText).mockReset()
  vi.mocked(generateHighlights).mockReset()
  vi.mocked(loadMediaImage).mockClear()
  vi.mocked(saveMediaImage).mockReset()
  vi.mocked(saveThumbnail).mockReset().mockResolvedValue('b'.repeat(32))
  vi.mocked(resolvePreviewImage).mockReset().mockResolvedValue('https://example.com/auto.png')
  host = document.body.appendChild(document.createElement('div'))
})
afterEach(() => { act(() => render(null, host)); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })

it.each([
  ['ja', '管理者にメンバーとして承認', '投稿の承認を申請', '申請は公開されます。', 'mistl のルート DID', '管理者の承認をお待ちください。'],
  ['en', 'An administrator must approve you as a member', 'Request posting access', 'Your request is public.', 'mistl root DID', 'Waiting for an administrator'],
  ['zh', '需要管理员批准你成为成员', '申请发布权限', '你的申请是公开的。', 'mistl 根 DID', '正在等待管理员批准'],
] as const)('explains posting approval in %s and shows when a request is pending', (language, requirement, action, publicNote, root, waiting) => {
  const hasPendingApprovalRequest = vi.fn(() => false)
  const getSelf = vi.fn(() => ({ delegation: undefined as object | undefined }))
  const runtime = { getSelf, hasPendingApprovalRequest, preferences: createLocalPreferences() } as unknown as Runtime
  const draw = () => act(() => render(<LanguageContext.Provider value={language}>
    <ApprovalPrompt runtime={runtime} />
  </LanguageContext.Provider>, host))

  draw()
  expect(host.textContent).toContain(requirement)
  expect(host.textContent).toContain(publicNote)
  const guide = messages[language].joinGuide
  expect(host.querySelector('h1')?.textContent).toBe(guide.title)
  expect([...host.querySelectorAll('.join-guide h2')].map(heading => heading.textContent))
    .toEqual([guide.canTitle, guide.whyTitle, guide.flowTitle, guide.firstTitle])
  expect(host.querySelectorAll('.join-guide ul li')).toHaveLength(guide.can.length)
  expect(host.querySelectorAll('.join-guide ol li')).toHaveLength(guide.flow.length)
  for (const text of [guide.why, guide.first]) expect(host.textContent).toContain(text)
  const warning = host.querySelector('.public-request-warning')
  expect(warning?.textContent).toContain(guide.publicWarning)
  expect(host.querySelector('textarea')?.getAttribute('aria-describedby')).toBe(warning?.id)
  expect(host.textContent).not.toContain(root)
  expect(host.querySelector('button[type="submit"]')?.textContent).toBe(action)

  getSelf.mockReturnValue({ delegation: {} })
  hasPendingApprovalRequest.mockReturnValue(true)
  draw()
  expect(host.textContent).toContain(root)
  expect(host.querySelector('[role="status"]')?.textContent).toContain(waiting)
  expect(host.querySelector('form')).toBeNull()
  expect(host.textContent).toContain(guide.flow[2])
  expect(host.querySelector('.public-request-warning')).not.toBeNull()
})

function setup(project?: ProjectRecord, draft?: Draft, language: Language = 'en') {
  const preferences = createLocalPreferences()
  if (draft) preferences.setDraft(project?.projectId ?? 'new', draft)
  const saveProject = vi.fn<Runtime['saveProject']>(async () => PROJECT_ID)
  const stopDeveloping = vi.fn()
  const startDeveloping = vi.fn(() => stopDeveloping)
  const runtime = {
    preferences, saveProject, getSelf: () => ({ id: 'did:key:self' }), getCatalog: () => ({ groups: new Map(), profiles: new Map() }), displayNameFor: () => 'Me',
    presence: { startDeveloping },
  } as unknown as Runtime
  function Harness() {
    const [, refresh] = useState(0)
    useEffect(() => preferences.subscribe(() => refresh(n => n + 1)), [])
    return <LanguageContext.Provider value={language}><ProjectForm runtime={runtime} project={project} /></LanguageContext.Provider>
  }
  act(() => render(<Harness />, host))
  return { preferences, saveProject, startDeveloping, stopDeveloping }
}

it('marks the local member as developing for the lifetime of the form', () => {
  const { startDeveloping, stopDeveloping } = setup()
  expect(startDeveloping).toHaveBeenCalledWith(undefined)
  expect(stopDeveloping).not.toHaveBeenCalled()
  act(() => render(null, host))
  expect(stopDeveloping).toHaveBeenCalledOnce()
})

const sectionTab = (section: string) => host.querySelector<HTMLButtonElement>(`.project-form-tabs [id$="-${section}"]`)!
const sectionPanel = (section: string) => host.querySelector<HTMLElement>(`.project-form-panel[id$="-${section}"]`)!
function openSection(section: string) {
  act(() => sectionTab(section).click())
  expect(sectionPanel(section).hidden).toBe(false)
}

function type(selector: string, value: string) {
  const input = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!
  const panel = input.closest<HTMLElement>('.project-form-panel')
  if (panel?.hidden) openSection(panel.id.split('-').at(-1)!)
  act(() => {
    input.value = value
    input.dispatchEvent(new InputEvent('input', { bubbles: true }))
  })
}

const activePanel = '.post-languages [role="tabpanel"]:not([hidden])'
const tab = (lang: string) => host.querySelector<HTMLButtonElement>(`[role="tab"][lang="${lang}"]`)!
const choiceButtons = (field: 'kind' | 'rating') =>
  [...host.querySelectorAll<HTMLButtonElement>(`[role="group"][aria-labelledby$="-${field}"] button`)]
const submit = () => act(async () => {
  host.querySelector('form')!.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))
})

it('persists the chosen category in a draft and includes it when publishing', async () => {
  const { preferences, saveProject } = setup(undefined, { ...emptyDraft(), title: 'Title', summary: 'Summary' })
  const buttons = choiceButtons('kind')
  expect(buttons.map(button => button.textContent)).toEqual(['Not set', 'Game', 'Tool', 'Art'])
  expect(buttons[0].getAttribute('aria-pressed')).toBe('true')
  act(() => buttons[2].click())
  expect(buttons[2].getAttribute('aria-pressed')).toBe('true')
  expect(preferences.get().drafts.new.value?.kind).toBe('tool')
  expect(createLocalPreferences().get().drafts.new.value?.kind).toBe('tool')
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: 'tool' }), undefined)
})

it('loads an explicit category for editing and allows clearing it', async () => {
  const project = { ...projectFields, projectId: PROJECT_ID, kind: 'art' } as ProjectRecord
  const { preferences, saveProject } = setup(project)
  const buttons = choiceButtons('kind')
  expect(buttons[3].getAttribute('aria-pressed')).toBe('true')
  act(() => buttons[0].click())
  expect(buttons[0].getAttribute('aria-pressed')).toBe('true')
  expect(preferences.get().drafts[PROJECT_ID].value?.kind).toBeUndefined()
  await submit()
  expect(saveProject).toHaveBeenCalledOnce()
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('kind')
})

it('shows a compact highlights field with a live count of nonempty captions and a growing summary', () => {
  setup()
  const highlights = host.querySelector<HTMLTextAreaElement>('textarea[id$="-highlights"]')!
  const summary = host.querySelector<HTMLTextAreaElement>('textarea[id$="-summary"]')!
  const count = host.querySelector('.highlights-count')!
  expect(highlights.placeholder).toBe('One per line (up to 8)')
  expect(highlights.getAttribute('rows')).toBe('3')
  expect(highlights.classList.contains('project-highlights-textarea')).toBe(true)
  expect(summary.getAttribute('rows')).toBe('2')
  expect(summary.classList.contains('project-summary-textarea')).toBe(true)
  expect(host.querySelector(`label[for="${highlights.id}"] svg`)).not.toBeNull()
  expect(highlights.getAttribute('aria-describedby')).toBe(count.id)
  expect(count.textContent).toBe('0/8')
  type('textarea[id$="-highlights"]', 'First\n\nSecond\n ')
  expect(count.textContent).toBe('2/8')
  type('textarea[id$="-highlights"]', Array(9).fill('caption').join('\n'))
  expect(count.textContent).toBe('9/8')
  type('textarea[id$="-highlights"]', '')
  expect(count.textContent).toBe('0/8')
})

it('normalizes highlights and BGM from draft input, validating and focusing their sections', async () => {
  const { preferences, saveProject } = setup(undefined, { ...emptyDraft(), title: 'Title', summary: 'Summary' })
  type('textarea[id$="-highlights"]', Array(9).fill('caption').join('\n'))
  await submit()
  expect(saveProject).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(host.querySelector('textarea[id$="-highlights"]'))
  expect(sectionTab('basic').dataset.error).toBe('true')
  type('textarea[id$="-highlights"]', '  魔法を作る  \n\n👩🏽‍🚀')
  type('input[id$="-bgmUrl"]', 'javascript:alert(1)')
  await submit()
  expect(saveProject).not.toHaveBeenCalled()
  expect(sectionTab('media').dataset.error).toBe('true')
  expect(document.activeElement).toBe(host.querySelector('input[id$="-bgmUrl"]'))
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Preview BGM"]')?.disabled).toBe(true)
  type('input[id$="-bgmUrl"]', ' https://example.com/music.mp3 ')
  expect(host.querySelector<HTMLButtonElement>('[aria-label="Preview BGM"]')?.disabled).toBe(false)
  expect(preferences.get().drafts.new.value?.highlights).toBe('  魔法を作る  \n\n👩🏽‍🚀')
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ highlights: ['魔法を作る', '👩🏽‍🚀'], bgmUrl: 'https://example.com/music.mp3' }), undefined)
})

it('loads author highlights and BGM when editing and omits cleared optional keys', async () => {
  const project = { ...projectFields, projectId: PROJECT_ID, highlights: ['One', 'Two'], bgmUrl: 'https://example.com/music.ogg' } as ProjectRecord
  const { saveProject } = setup(project)
  expect(host.querySelector<HTMLTextAreaElement>('textarea[id$="-highlights"]')?.value).toBe('One\nTwo')
  expect(host.querySelector<HTMLInputElement>('input[id$="-bgmUrl"]')?.value).toBe(project.bgmUrl)
  type('textarea[id$="-highlights"]', '')
  type('input[id$="-bgmUrl"]', '')
  await submit()
  expect(saveProject).toHaveBeenCalledOnce()
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('highlights')
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('bgmUrl')
})

it('generates editable author highlights only when AI is configured, with loading and error states', async () => {
  configureAi()
  const { preferences } = setup(undefined, { ...emptyDraft(), title: 'Title', summary: 'Summary', description: 'Description' })
  let finish!: (lines: string[]) => void
  vi.mocked(generateHighlights).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  act(() => button('Generate with AI').click())
  await vi.waitFor(() => expect(generateHighlights).toHaveBeenCalledExactlyOnceWith({ title: 'Title', summary: 'Summary', description: 'Description' }))
  expect(button('Generate with AI').disabled).toBe(true)
  expect(host.textContent).toContain('Generating…')
  await act(async () => finish(['Create magic', 'Explore forests']))
  expect(host.querySelector<HTMLTextAreaElement>('textarea[id$="-highlights"]')?.value).toBe('Create magic\nExplore forests')
  expect(host.querySelector('.highlights-count')?.textContent).toBe('2/8')
  expect(button('Generate with AI').classList.contains('ai-field-button')).toBe(true)
  type('textarea[id$="-highlights"]', 'Edited caption')
  vi.mocked(generateHighlights).mockRejectedValueOnce(new Error('Model unavailable'))
  await act(async () => { button('Generate with AI').click(); await vi.dynamicImportSettled() })
  expect(host.textContent).toContain('Model unavailable')
  expect(preferences.get().drafts.new.value?.highlights).toBe('Edited caption')
})

it('does not offer generation without a configured model', () => {
  setup()
  expect([...host.querySelectorAll('button')].some(item => item.textContent === 'Generate with AI')).toBe(false)
})

it('auditions the BGM only on request and stops when leaving the media tab', async () => {
  vi.stubGlobal('AudioContext', undefined)
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  setup(undefined, { ...emptyDraft(), bgmUrl: 'https://example.com/song.mp3' })
  openSection('media')
  expect(play).not.toHaveBeenCalled()
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Preview BGM"]')!.click())
  expect(play).toHaveBeenCalledOnce()
  expect(host.querySelector('button[aria-label="Preview BGM"][aria-pressed="true"]')).not.toBeNull()
  openSection('basic')
  expect(pause).toHaveBeenCalledOnce()
  openSection('media')
  expect(host.querySelector('button[aria-label="Preview BGM"][aria-pressed="false"]')).not.toBeNull()
})

it('shows only the selected section and keeps common actions available in every section', () => {
  setup()
  expect(sectionTab('basic').getAttribute('aria-selected')).toBe('true')
  for (const section of ['basic', 'media', 'links', 'recruitment']) {
    openSection(section)
    for (const panel of host.querySelectorAll<HTMLElement>('.project-form-panel')) {
      expect(panel.hidden).toBe(panel !== sectionPanel(section))
    }
    const selected = sectionTab(section)
    expect(selected.getAttribute('aria-selected')).toBe('true')
    expect(selected.getAttribute('aria-controls')).toBe(sectionPanel(section).id)
    expect(sectionPanel(section).getAttribute('aria-labelledby')).toBe(selected.id)
    expect(selected.tabIndex).toBe(0)
    expect(host.querySelectorAll('.project-form-tabs [tabindex="0"]')).toHaveLength(1)
    expect(host.querySelector('button[type="submit"]')?.closest('[role="tabpanel"]')).toBeNull()
    expect(button('Preview').closest('[role="tabpanel"]')).toBeNull()
  }
})

it('moves and focuses section tabs with arrows, Home and End without changing the language tab', () => {
  setup()
  act(() => tab('ja').click())
  const key = (from: string, pressed: string, to: string) => {
    sectionTab(from).focus()
    act(() => { sectionTab(from).dispatchEvent(new KeyboardEvent('keydown', { key: pressed, bubbles: true, cancelable: true })) })
    expect(document.activeElement).toBe(sectionTab(to))
    expect(sectionTab(to).getAttribute('aria-selected')).toBe('true')
    expect(sectionPanel(to).hidden).toBe(false)
  }
  key('basic', 'ArrowRight', 'media')
  key('media', 'ArrowLeft', 'basic')
  key('basic', 'ArrowLeft', 'recruitment')
  key('recruitment', 'ArrowRight', 'basic')
  key('basic', 'End', 'recruitment')
  key('recruitment', 'Home', 'basic')
  expect(tab('ja').getAttribute('aria-selected')).toBe('true')
})

it('keeps draft text, pending tags and roles, gallery and pending media URL across sections', async () => {
  const { preferences, saveProject } = setup()
  type(activePanel + ' input', 'Title')
  type(activePanel + ' textarea', 'Summary')
  type('.tag-input input', 'Pending tag')
  openSection('media')
  type('.media-editor-url input', 'https://example.com/image.png')
  act(() => button('Add').click())
  type('.media-editor-url input', 'https://example.com/video.mp4')
  openSection('links')
  type('input[type="url"]', 'https://example.com/game')
  openSection('recruitment')
  act(() => recruitmentSwitch().click())
  expect(sectionTab('recruitment').querySelector('.project-tab-active')).not.toBeNull()
  type('.recruitment-editor .tag-input input', 'Pending role')
  type('textarea[name="recruitment-description"]', 'Join us')
  openSection('basic')
  expect(host.querySelector<HTMLInputElement>(activePanel + ' input')?.value).toBe('Title')
  expect(host.querySelector<HTMLInputElement>('.tag-input input')?.value).toBe('Pending tag')
  openSection('media')
  expect(host.querySelector<HTMLInputElement>('.media-editor-url input')?.value).toBe('https://example.com/video.mp4')
  expect(sectionPanel('media').querySelectorAll('.media-editor-tile')).toHaveLength(1)
  openSection('recruitment')
  expect(roleInput().value).toBe('Pending role')
  expect(createLocalPreferences().get().drafts.new.value).toMatchObject({
    title: 'Title', summary: 'Summary', url: 'https://example.com/game',
    media: [{ url: 'https://example.com/image.png' }], recruitment: { enabled: true, description: 'Join us' },
  })
  expect(preferences.get().drafts.new.value?.summary).toBe('Summary')
  await submit()
  expect(saveProject).not.toHaveBeenCalled()
  expect(sectionPanel('media').hidden).toBe(false)
  expect(sectionTab('media').dataset.error).toBe('true')
  expect(host.querySelector('.media-url-pending [role="alert"]')?.textContent).toContain('not been added')
  expect(document.activeElement).toBe(host.querySelector('.media-editor-url input'))
  act(() => button('Discard').click())
  expect(sectionTab('media').dataset.error).toBe('false')
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    tags: ['Pending tag'], recruitment: { roles: ['Pending role'], description: 'Join us' },
    media: [{ url: 'https://example.com/image.png' }],
  }), undefined)
})

it('commits a focused tag on blur when moving to another section, without losing it from the draft', () => {
  const { preferences } = setup()
  const input = sectionPanel('basic').querySelector<HTMLInputElement>('.tag-input input')!
  input.focus()
  type('.tag-input input', 'Blur tag')
  act(() => { sectionTab('media').focus() })
  openSection('media')
  expect(preferences.get().drafts.new.value?.tags).toBe('Blur tag')
  openSection('basic')
  expect(sectionPanel('basic').querySelector('.tag-chip > span')?.textContent).toBe('Blur tag')
})

it('explains the tag limit and keeps the existing cap', async () => {
  const { saveProject } = setup(undefined, { ...emptyDraft(), title: 'Title', summary: 'Summary' })
  const tags = Array.from({ length: LIMITS.tags + 1 }, (_, i) => `Tag ${i}`)
  type('.tag-input input', tags.join(','))
  const input = host.querySelector<HTMLInputElement>('.tag-input input')!
  expect(input.readOnly).toBe(true)
  expect(input.getAttribute('aria-describedby')?.split(' ').map(id => document.getElementById(id)?.textContent))
    .toContain(messages.en.tagLimitReached(LIMITS.tags))
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ tags: tags.slice(0, LIMITS.tags) }), undefined)
})

it('marks all invalid sections and reveals and focuses the first invalid field in section order', async () => {
  const { saveProject } = setup()
  type('input[type="url"]', 'invalid')
  type('input[id$="-repoUrl"]', 'ftp://example.com/repo')
  type('.media-editor-url input', 'http://example.com/image.png')
  act(() => button('Add').click())
  expect(sectionTab('media').dataset.error).toBe('true')
  openSection('recruitment')
  await submit()
  expect(sectionTab('basic').dataset.error).toBe('true')
  expect(sectionTab('links').dataset.error).toBe('true')
  expect(sectionPanel('basic').hidden).toBe(false)
  expect(document.activeElement).toBe(host.querySelector(activePanel + ' input'))
  type(activePanel + ' input', 'Title')
  type(activePanel + ' textarea', 'Summary')
  expect(sectionTab('basic').dataset.error).toBe('false')
  await submit()
  expect(sectionPanel('media').hidden).toBe(false)
  expect(document.activeElement).toBe(host.querySelector('.media-editor-url input'))
  type('.media-editor-url input', 'https://example.com/image.png')
  act(() => button('Add').click())
  expect(sectionTab('media').dataset.error).toBe('false')
  await submit()
  expect(sectionPanel('links').hidden).toBe(false)
  expect(document.activeElement).toBe(host.querySelector('input[id$="-url"]'))
  type('input[id$="-url"]', 'https://example.com')
  await submit()
  expect(sectionTab('links').dataset.error).toBe('true')
  expect(document.activeElement).toBe(host.querySelector('input[id$="-repoUrl"]'))
  expect(saveProject).not.toHaveBeenCalled()
  type('input[id$="-repoUrl"]', 'https://example.com/repo')
  expect(sectionTab('links').dataset.error).toBe('false')
  await submit()
  expect(saveProject).toHaveBeenCalledOnce()
})

it('edits, validates and persists independent official and game URLs', async () => {
  const { saveProject } = setup(undefined, { ...emptyDraft(), title: 'Game', summary: 'Summary', url: 'https://example.com/about' })
  openSection('links')
  const official = host.querySelector<HTMLInputElement>('input[id$="-url"]')!
  const game = host.querySelector<HTMLInputElement>('input[id$="-gameUrl"]')!
  expect(official.labels?.[0].textContent).toContain('Official page URL')
  expect(game.labels?.[0].textContent).toContain('Game URL')
  expect(official.value).toBe('https://example.com/about')
  expect(game.value).toBe('')
  expect(game.required).toBe(false)
  expect(game.maxLength).toBe(LIMITS.url)
  type('input[id$="-gameUrl"]', 'ftp://example.com/game')
  await submit()
  expect(document.activeElement).toBe(game)
  expect(game.getAttribute('aria-invalid')).toBe('true')
  expect(saveProject).not.toHaveBeenCalled()
  type('input[id$="-gameUrl"]', 'https://example.com/game')
  expect(createLocalPreferences().get().drafts.new.value).toMatchObject({ url: official.value, gameUrl: game.value })
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ url: 'https://example.com/about', gameUrl: 'https://example.com/game' }), undefined)
})

it('loads the published game URL and omits it when cleared', async () => {
  const project = { ...projectFields, projectId: PROJECT_ID, gameUrl: 'https://example.com/game' } as ProjectRecord
  const { saveProject } = setup(project)
  openSection('links')
  expect(host.querySelector<HTMLInputElement>('input[id$="-gameUrl"]')?.value).toBe(project.gameUrl)
  type('input[id$="-gameUrl"]', '')
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ url: project.url }), PROJECT_ID)
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('gameUrl')
})

const vrchatCheckbox = () => host.querySelector<HTMLInputElement>('input[name="vrchat-world"]')!

it('offers an unchecked VRChat world checkbox and omits the key unless it is checked', async () => {
  const { saveProject } = setup(undefined, { ...emptyDraft(), title: 'Game', summary: 'Summary' })
  openSection('links')
  expect(vrchatCheckbox().type).toBe('checkbox')
  expect(vrchatCheckbox().checked).toBe(false)
  expect(vrchatCheckbox().labels?.[0].textContent).toContain('Publish to a VRChat world')
  await submit()
  expect(saveProject).toHaveBeenCalledOnce()
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('vrchatWorld')
})

it('restores the VRChat world choice after reopening a draft and saves it when checked', async () => {
  setup(undefined, { ...emptyDraft(), title: 'Game', summary: 'Summary' })
  openSection('links')
  act(() => vrchatCheckbox().click())
  act(() => render(null, host))

  const { saveProject } = setup()
  openSection('links')
  expect(vrchatCheckbox().checked).toBe(true)
  act(() => vrchatCheckbox().click())
  expect(vrchatCheckbox().checked).toBe(false)
  expect(createLocalPreferences().get().drafts.new.value).not.toHaveProperty('vrchatWorld')
  act(() => vrchatCheckbox().click())
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ vrchatWorld: true }), undefined)
})

it('restores the VRChat world choice when editing and drops it when unchecked', async () => {
  const project = { ...projectFields, projectId: PROJECT_ID, vrchatWorld: true } as ProjectRecord
  const { saveProject } = setup(project)
  openSection('links')
  expect(vrchatCheckbox().checked).toBe(true)
  act(() => vrchatCheckbox().click())
  await submit()
  expect(saveProject).toHaveBeenCalledOnce()
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('vrchatWorld')
})

it('keeps a published VRChat world choice when saving an edit untouched', async () => {
  const project = { ...projectFields, projectId: PROJECT_ID, vrchatWorld: true } as ProjectRecord
  const { saveProject } = setup(project)
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ vrchatWorld: true }), PROJECT_ID)
})

const questionSelector = 'input[name="review-question"]'
const questionInput = () => host.querySelector<HTMLInputElement>(questionSelector)!

it('restores the optional reviewer question from a draft and trims it when publishing', async () => {
  setup(undefined, { ...emptyDraft(), title: 'Game', summary: 'Summary' })
  expect(questionInput().type).toBe('text')
  expect(questionInput().maxLength).toBe(LIMITS.reviewQuestion)
  expect(questionInput().value).toBe('')
  expect(questionInput().required).toBe(false)
  expect(questionInput().labels?.[0].textContent).toBe('Question for reviewers (optional)')
  type(questionSelector, '  What worked?  ')
  act(() => render(null, host))

  const { saveProject } = setup()
  expect(questionInput().value).toBe('  What worked?  ')
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reviewQuestion: 'What worked?' }), undefined)
})

it('prefills an existing question and saves an edited value', async () => {
  const { saveProject } = setup({ ...projectFields, projectId: PROJECT_ID, reviewQuestion: 'What worked?' } as ProjectRecord)
  expect(questionInput().value).toBe('What worked?')
  type(questionSelector, 'Which level was hardest?')
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reviewQuestion: 'Which level was hardest?' }), PROJECT_ID)
})

it.each(['', '   '])('omits the question after clearing it to %o', async value => {
  const project = { ...projectFields, projectId: PROJECT_ID, reviewQuestion: 'What worked?' } as ProjectRecord
  setup(project)
  type(questionSelector, value)
  act(() => render(null, host))

  const { saveProject } = setup(project)
  expect(questionInput().value).toBe(value)
  await submit()
  expect(saveProject).toHaveBeenCalledOnce()
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('reviewQuestion')
})

const ratingButton = (label: string) => choiceButtons('rating').find(button => button.textContent === label)!

it('offers all ages by default and omits the rating key unless adult is chosen', async () => {
  const { saveProject } = setup(undefined, { ...emptyDraft(), title: 'Game', summary: 'Summary' })
  expect(ratingButton('All ages').getAttribute('aria-pressed')).toBe('true')
  expect(ratingButton('Adult (18+)').getAttribute('aria-pressed')).toBe('false')
  await submit()
  expect(saveProject).toHaveBeenCalledOnce()
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('contentRating')
})

it('restores the adult choice after reopening a draft, can go back to all ages, and saves adult', async () => {
  setup(undefined, { ...emptyDraft(), title: 'Game', summary: 'Summary' })
  act(() => ratingButton('Adult (18+)').click())
  act(() => render(null, host))

  const { saveProject } = setup()
  expect(ratingButton('Adult (18+)').getAttribute('aria-pressed')).toBe('true')
  act(() => ratingButton('All ages').click())
  expect(ratingButton('All ages').getAttribute('aria-pressed')).toBe('true')
  expect(createLocalPreferences().get().drafts.new.value).not.toHaveProperty('contentRating')
  act(() => ratingButton('Adult (18+)').click())
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ contentRating: 'adult' }), undefined)
})

it('restores the adult choice when editing, keeps it when saving untouched, and drops it when changed', async () => {
  const project = { ...projectFields, projectId: PROJECT_ID, contentRating: 'adult' } as ProjectRecord
  const untouched = setup(project)
  expect(ratingButton('Adult (18+)').getAttribute('aria-pressed')).toBe('true')
  await submit()
  expect(untouched.saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ contentRating: 'adult' }), PROJECT_ID)
  act(() => render(null, host))

  const changed = setup(project)
  act(() => ratingButton('All ages').click())
  await submit()
  expect(changed.saveProject).toHaveBeenCalledOnce()
  expect(changed.saveProject.mock.calls[0][0]).not.toHaveProperty('contentRating')
})

it('reads an unknown rating on an edited work as all ages', async () => {
  const project = { ...projectFields, projectId: PROJECT_ID, contentRating: 'future' } as unknown as ProjectRecord
  const { saveProject } = setup(project)
  expect(ratingButton('All ages').getAttribute('aria-pressed')).toBe('true')
  await submit()
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('contentRating')
})

it('gates adult editor media and lets the author confirm age in the preview without publishing', async () => {
  const media = [{ cid: 'a'.repeat(32) }, { url: 'https://example.com/cover.png' }]
  const project = { ...projectFields, projectId: PROJECT_ID, contentRating: 'adult', media } as ProjectRecord
  const { saveProject } = setup(project)
  openSection('media')
  expect(host.querySelectorAll('.media-editor-preview .adult-badge')).toHaveLength(2)
  expect(host.querySelector('.media-editor-preview img')).toBeNull()
  expect(loadMediaImage).not.toHaveBeenCalled()

  const preview = [...host.querySelectorAll('button')].find(button => button.textContent === 'Preview')!
  act(() => preview.click())
  expect(host.querySelector('.project-preview .adult-cover')).not.toBeNull()
  expect(host.querySelector('.project-preview img, .project-preview video, .project-preview iframe')).toBeNull()
  expect(loadMediaImage).not.toHaveBeenCalled()

  const openAgeDialog = () => act(() => host.querySelector<HTMLButtonElement>('.project-preview .adult-cover button')!.click())
  const respond = (value: 'cancel' | 'confirm') => {
    const button = host.querySelector<HTMLButtonElement>(`.confirm-dialog button[value="${value}"]`)!
    act(() => {
      button.form!.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: button }))
    })
  }
  openAgeDialog()
  expect(host.querySelector('.confirm-dialog')?.textContent).toContain('Are you 18 or older?')
  respond('cancel')
  expect(readAdultSettings().confirmed).toBe(false)
  expect(loadMediaImage).not.toHaveBeenCalled()

  openAgeDialog()
  respond('confirm')
  expect(readAdultSettings()).toEqual({ confirmed: true, mode: 'show' })
  await vi.waitFor(() => expect(host.querySelector('.project-preview .media-gallery img')).not.toBeNull())
  expect(saveProject).not.toHaveBeenCalled()
})

it('publishes a project without a URL and clears its draft', async () => {
  const { preferences, saveProject } = setup()
  type(activePanel + ' input', 'Game without a website')
  type(activePanel + ' textarea', 'A work in progress')
  openSection('links')
  const url = host.querySelector<HTMLInputElement>('input[type="url"]')!
  expect(url.required).toBe(false)
  expect(url.value).toBe('')
  expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false)
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Game without a website', summary: 'A work in progress' }), undefined)
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('url')
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('gameUrl')
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('recruitment')
  expect(preferences.get().drafts.new.value).toBeNull()
  expect(resolvePreviewImage).not.toHaveBeenCalled()
})

it('still rejects a malformed URL when one is entered', async () => {
  const { saveProject } = setup()
  type(activePanel + ' input', 'Game')
  type(activePanel + ' textarea', 'Summary')
  type('input[type="url"]', 'not a URL')
  await submit()
  expect(saveProject).not.toHaveBeenCalled()
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(messages.en.invalidProjectLink(messages.en.projectUrl))
})

it.each(languages)('shows both required messages inline in %s and focuses the title', async language => {
  const { saveProject } = setup(undefined, { ...emptyDraft(), lang: 'en' }, language)
  const t = messages[language]
  openSection('links')
  await submit()
  const title = host.querySelector<HTMLInputElement>(activePanel + ' input')!
  const summary = host.querySelector<HTMLTextAreaElement>(activePanel + ' textarea')!
  expect(saveProject).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(title)
  for (const [field, label] of [[title, t.title], [summary, t.summary]] as const) {
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(field.parentElement?.querySelector('[role="alert"]')?.textContent).toBe(t.missingPostField('English', label))
    expect(field.parentElement?.querySelector('[role="alert"]')?.id).toBe(field.getAttribute('aria-describedby'))
  }
})

it.each(languages)('shows the gallery URL HTTPS requirement inline in %s', async language => {
  const { saveProject } = setup(undefined, { ...emptyDraft(), title: 'Game', summary: 'Summary' }, language)
  type('.media-editor-url input', 'http://example.com/cover.png')
  openSection('links')
  await submit()
  const input = host.querySelector<HTMLInputElement>('.media-editor-url input')!
  expect(saveProject).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(input)
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe(messages[language].invalidMediaUrl)
})

it('allows editing a project without a URL and removing an existing URL', async () => {
  const project = { ...projectFields, url: undefined, projectId: PROJECT_ID } as ProjectRecord
  const { saveProject } = setup(project)
  openSection('links')
  expect(host.querySelector<HTMLInputElement>('input[type="url"]')?.value).toBe('')
  type('input[type="url"]', 'https://example.com/game')
  type('input[type="url"]', '')
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: project.title }), PROJECT_ID)
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('url')
})

function configureAi() {
  const config = emptyLlmConfig()
  config.providers.push({ id: 'api', label: 'API', apiKey: '', baseUrl: 'https://example.com/v1' })
  config.defaultModel = { providerId: 'api', model: 'translator' }
  saveLlmConfig(config)
}

const button = (label: string) => [...host.querySelectorAll('button')].find(element => element.textContent === label)!
function translate(label: string) {
  button('AI translate').click()
  button(label).click()
}
const translated = { title: '中文标题', summary: '中文概要', description: '# 说明' }

it('fills the selected target tab as a draft and keeps the primary language', async () => {
  configureAi()
  const { preferences, saveProject } = setup()
  vi.mocked(translateProjectText).mockResolvedValue(translated)
  type(activePanel + ' input', 'English title')
  type(activePanel + ' textarea', 'English summary')
  act(() => tab('zh-Hans').click())
  await act(async () => { translate('AI translate from English'); await vi.dynamicImportSettled() })
  expect(translateProjectText).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'English title' }), 'en', 'zh')
  expect(preferences.get().drafts.new.value).toMatchObject({ lang: 'en', title: 'English title', translations: { zh: translated } })
  expect(host.querySelector<HTMLInputElement>(activePanel + ' input')?.value).toBe(translated.title)
  expect(saveProject).not.toHaveBeenCalled()
})

it('offers a settings link when no model is configured', async () => {
  setup()
  type(activePanel + ' input', 'English title')
  act(() => tab('zh-Hans').click())
  await act(async () => { translate('AI translate from English') })
  expect(host.querySelector('a[href="#/settings"]')?.textContent).toBe('Open AI translation settings')
  expect(translateProjectText).not.toHaveBeenCalled()
})

it('bulk translates only empty tabs and preserves edits made during the request', async () => {
  configureAi()
  const { preferences } = setup()
  act(() => preferences.setDraft('new', { ...emptyDraft(), lang: 'en', title: 'Title', summary: 'Summary', translations: { ja: { title: '日本語', summary: '', description: '' } } }))
  let complete!: (value: typeof translated) => void
  vi.mocked(translateProjectText).mockReturnValue(new Promise(resolve => { complete = resolve }))
  act(() => translate('AI translate empty languages'))
  await vi.waitFor(() => expect(translateProjectText).toHaveBeenCalledTimes(1))
  expect(button('AI translate').disabled).toBe(true)
  expect(host.querySelector('[role="status"]')?.textContent).toContain('Translating')
  type('input[type="url"]', 'https://project.example')
  await act(async () => { complete(translated) })
  expect(preferences.get().drafts.new.value).toMatchObject({ url: 'https://project.example', translations: { ja: { title: '日本語' }, zh: translated } })
})

it('asks before overwriting existing translations and respects cancellation', async () => {
  configureAi()
  const { preferences } = setup()
  act(() => preferences.setDraft('new', { ...emptyDraft(), lang: 'en', title: 'Title', translations: { zh: translated } }))
  act(() => tab('zh-Hans').click())
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  await act(async () => { translate('AI translate from English') })
  expect(confirm).toHaveBeenCalledOnce()
  expect(translateProjectText).not.toHaveBeenCalled()
  expect(preferences.get().drafts.new.value?.translations?.zh).toEqual(translated)
})

it('translates empty languages sequentially and skips a tab filled during translation', async () => {
  configureAi()
  const { preferences } = setup()
  act(() => preferences.setDraft('new', { ...emptyDraft(), lang: 'en', title: 'Title', summary: 'Summary' }))
  let complete!: (value: typeof translated) => void
  vi.mocked(translateProjectText).mockReturnValueOnce(new Promise(resolve => { complete = resolve })).mockResolvedValue(translated)
  act(() => translate('AI translate empty languages'))
  await vi.waitFor(() => expect(translateProjectText).toHaveBeenCalledTimes(1))
  expect(translateProjectText).toHaveBeenCalledWith(expect.anything(), 'en', 'ja')
  act(() => tab('zh-Hans').click())
  type(activePanel + ' input', '手动输入')
  await act(async () => { complete({ title: '日本語', summary: '概要', description: '' }) })
  expect(translateProjectText).toHaveBeenCalledTimes(1)
  expect(preferences.get().drafts.new.value?.translations).toMatchObject({ ja: { title: '日本語' }, zh: { title: '手动输入' } })
})

it('opens the incomplete language and publishes the translations and pending tag once complete', async () => {
  const { saveProject, preferences } = setup()
  expect(tab('en').getAttribute('aria-selected')).toBe('true')
  act(() => {
    tab('en').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
  })
  expect(document.activeElement).toBe(tab('zh-Hans'))
  type(activePanel + ' textarea', '中文概要')
  expect(tab('zh-Hans').dataset.state).toBe('partial')
  act(() => tab('en').click())
  type(activePanel + ' input', 'English title')
  type(activePanel + ' textarea', 'English summary')
  type('input[type="url"]', 'https://project.example')
  await submit()
  expect(saveProject).not.toHaveBeenCalled()
  expect(tab('zh-Hans').getAttribute('aria-selected')).toBe('true')
  expect(document.activeElement).toBe(host.querySelector(activePanel + ' input'))
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('中文')
  expect(preferences.get().drafts.new.value?.translations?.zh?.summary).toBe('中文概要')

  type(activePanel + ' input', '中文标题')
  type('.tag-input input', ' Tool ')
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    lang: 'en', title: 'English title', summary: 'English summary', tags: ['Tool'],
    translations: { zh: { title: '中文标题', summary: '中文概要', description: '' } },
  }), undefined)
  expect(preferences.get().drafts.new.value).toBeNull()
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('media')
})

it('uses a segmented tablist with keyboard focus and visible, non-color language states', async () => {
  setup()
  expect(tab('en').closest('.language-switcher')?.getAttribute('role')).toBe('tablist')
  expect(tab('en').getAttribute('aria-label')).toContain('Original · Empty')
  expect(tab('en').dataset.original).toBe('true')
  expect(tab('en').textContent).toContain('◆')
  expect(tab('en').textContent).toContain('○')
  expect(host.textContent).toContain('Original: English')
  act(() => { tab('en').dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true })) })
  expect(document.activeElement).toBe(tab('ja'))
  expect(tab('ja').tabIndex).toBe(0)
  type(activePanel + ' input', '日本語')
  expect(tab('ja').dataset.state).toBe('partial')
  expect(tab('ja').textContent).toContain('…')
  type(activePanel + ' textarea', '概要')
  expect(tab('ja').dataset.state).toBe('complete')
  expect(tab('ja').textContent).toContain('✓')
  await submit()
  expect(tab('en').dataset.state).toBe('error')
  expect(tab('en').textContent).toContain('!')
  expect(tab('en').getAttribute('aria-controls')).toBe(host.querySelector(activePanel)?.id)
  expect(tab('zh-Hans').dataset.state).toBe('empty')
})

it('swaps the original with a translation without losing any text, then publishes the new original', async () => {
  const english = { title: 'English', summary: 'English summary', description: 'English details' }
  const japanese = { title: '日本語', summary: '概要', description: '説明' }
  const { preferences, saveProject } = setup(undefined, { ...emptyDraft(), ...english, lang: 'en', translations: { ja: japanese, zh: translated }, tags: 'Game' })
  act(() => tab('ja').click())
  act(() => button('Set as original').click())
  expect(host.textContent).toContain('Original: 日本語')
  expect(preferences.get().drafts.new.value).toMatchObject({ lang: 'ja', ...japanese, translations: { en: english, zh: translated }, tags: 'Game' })
  expect(preferences.get().drafts.new.value?.translations).not.toHaveProperty('ja')
  act(() => tab('en').click())
  expect(host.querySelector<HTMLInputElement>(activePanel + ' input')?.value).toBe(english.title)
  act(() => tab('zh-Hans').click())
  expect(host.querySelector<HTMLInputElement>(activePanel + ' input')?.value).toBe(translated.title)
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ lang: 'ja', ...japanese, translations: { en: english, zh: translated } }), undefined)
})

it('marks title and summary required, makes empty translations optional, and counts description characters per language', () => {
  setup()
  expect(host.querySelectorAll(`${activePanel} label .required-mark`)).toHaveLength(2)
  expect(host.querySelector<HTMLInputElement>(activePanel + ' input')?.required).toBe(true)
  expect(host.querySelector<HTMLTextAreaElement>(activePanel + ' textarea')?.required).toBe(true)
  expect(host.querySelector(`${activePanel} .text-count`)?.textContent).toBe(`0/${LIMITS.description}`)
  type(`${activePanel} textarea[id$="-description"]`, '**Bold**')
  expect(host.querySelector(`${activePanel} .text-count`)?.textContent).toBe(`8/${LIMITS.description}`)
  act(() => tab('ja').click())
  expect(host.querySelector<HTMLInputElement>(activePanel + ' input')?.required).toBe(false)
  expect(host.querySelector(`${activePanel} .text-count`)?.textContent).toBe(`0/${LIMITS.description}`)
  type(`${activePanel} textarea[id$="-description"]`, '説明')
  expect(host.querySelector<HTMLInputElement>(activePanel + ' input')?.required).toBe(true)
  expect(host.querySelector(`${activePanel} .text-count`)?.textContent).toBe(`2/${LIMITS.description}`)
  expect(host.querySelector(`${activePanel} .project-description-field .info-hint`)).not.toBeNull()
  act(() => tab('en').click())
  expect(host.querySelector(`${activePanel} .text-count`)?.textContent).toBe(`8/${LIMITS.description}`)
})

it('reveals the media tab for an unadded URL and publishes once it has been added', async () => {
  const { saveProject } = setup(undefined, { ...emptyDraft(), title: 'Title', summary: 'Summary' })
  type('.media-editor-url input', 'https://example.com/image.png')
  openSection('links')
  await submit()
  expect(saveProject).not.toHaveBeenCalled()
  expect(sectionPanel('media').hidden).toBe(false)
  const input = host.querySelector<HTMLInputElement>('.media-editor-url input')!
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toContain('Add or Discard')
  act(() => button('Add').click())
  expect(input.value).toBe('')
  expect(input.getAttribute('aria-invalid')).toBeNull()
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ media: [{ url: 'https://example.com/image.png' }] }), undefined)
})

it('keeps one AI translation disclosure with individual and bulk actions on a separate row', () => {
  setup(undefined, { ...emptyDraft(), title: 'Title', summary: 'Summary' })
  act(() => tab('ja').click())
  const trigger = button('AI translate')
  const options = document.getElementById(trigger.getAttribute('aria-controls')!)!
  expect(options.hidden).toBe(true)
  expect(trigger.closest('.language-switcher')).toBeNull()
  act(() => trigger.click())
  expect(options.hidden).toBe(false)
  expect(options.querySelectorAll('button')).toHaveLength(2)
  act(() => { button('AI translate from English').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(options.hidden).toBe(true)
  expect(document.activeElement).toBe(trigger)
})

it('requires explicitly setting a filled language as the original when the default is empty and uses only the gallery', async () => {
  const { saveProject } = setup()
  openSection('media')
  expect(host.querySelectorAll('input[type="file"]')).toHaveLength(1)
  expect(host.querySelectorAll('.media-editor input[inputmode="url"]')).toHaveLength(1)
  expect(host.querySelector('.image-url-field, .draft-image')).toBeNull()
  openSection('basic')
  act(() => tab('ja').click())
  type(activePanel + ' input', '日本語タイトル')
  type(activePanel + ' textarea', '日本語概要')
  type('input[type="url"]', 'https://project.example')
  type('.media-editor-url input', 'https://project.example/image.png')
  act(() => button('Add').click())
  await submit()
  expect(saveProject).not.toHaveBeenCalled()
  expect(tab('en').getAttribute('aria-selected')).toBe('true')
  act(() => tab('ja').click())
  act(() => button('Set as original').click())
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    lang: 'ja', title: '日本語タイトル', summary: '日本語概要',
    translations: undefined, media: [{ url: 'https://project.example/image.png' }],
  }), undefined)
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('thumbnailCid')
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('thumbnailUrl')
})

const galleryUrl = 'https://example.com/gallery.png'
const legacyUrl = 'https://example.com/legacy.png'

it('migrates a stored draft cover to the first item and saves only the gallery', async () => {
  const cid = 'a'.repeat(32)
  const { preferences, saveProject } = setup(undefined, {
    ...emptyDraft(), title: 'Title', summary: 'Summary', url: 'https://example.com',
    thumbnailCid: cid, media: [{ url: galleryUrl }, { cid }],
  })
  const media = [{ cid, thumb: cid }, { url: galleryUrl }]
  expect(preferences.get().drafts.new.value?.media).toEqual(media)
  expect(preferences.get().drafts.new.value).not.toHaveProperty('thumbnailCid')
  openSection('media')
  expect(host.querySelector('.media-editor-tile[data-cover="true"] .media-editor-cover-badge')?.textContent).toBe('Cover')
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ media }), undefined)
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('thumbnailCid')
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('thumbnailUrl')
})

it('folds a published legacy URL into the gallery when editing and saves no legacy fields', async () => {
  const project = { ...projectFields, projectId: PROJECT_ID, thumbnailUrl: legacyUrl, media: [{ url: galleryUrl }, { url: legacyUrl }] } as ProjectRecord
  const { saveProject } = setup(project)
  openSection('media')
  expect([...host.querySelectorAll('.media-editor-tile img')].map(img => img.getAttribute('src'))).toEqual([legacyUrl, galleryUrl])
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ media: [{ url: legacyUrl }, { url: galleryUrl }] }), PROJECT_ID)
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('thumbnailCid')
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('thumbnailUrl')
})

it('debounces the automatic preview URL and hides the preview when media is added', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('IntersectionObserver', undefined)
  setup()
  type('input[id$="-gameUrl"]', 'http://example.com/game')
  openSection('media')
  expect(host.querySelector('.media-editor-auto-cover')).toBeNull()
  await act(async () => { await vi.advanceTimersByTimeAsync(350) })
  expect(host.querySelector('.media-editor-auto-cover')).not.toBeNull()
  expect(resolvePreviewImage).toHaveBeenCalledExactlyOnceWith('http://example.com/game')
  type('input[id$="-url"]', 'https://example.com/about')
  openSection('media')
  await act(async () => { await vi.advanceTimersByTimeAsync(350) })
  expect(resolvePreviewImage).toHaveBeenLastCalledWith('https://example.com/about')
  type('.media-editor-url input', galleryUrl)
  act(() => button('Add').click())
  expect(host.querySelector('.media-editor-auto-cover')).toBeNull()
})

it('persists gallery URLs in the draft and includes them when publishing', async () => {
  const { preferences, saveProject } = setup()
  type(activePanel + ' input', 'Title')
  type(activePanel + ' textarea', 'Summary')
  type('input[type="url"]', 'https://project.example')
  type('.media-editor-url input', galleryUrl)
  act(() => button('Add').click())
  expect(preferences.get().drafts.new.value?.media).toEqual([{ url: galleryUrl }])
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ media: [{ url: galleryUrl }] }), undefined)
})

it('loads the published gallery when editing and omits the emptied gallery on save', async () => {
  const project = { ...projectFields, projectId: PROJECT_ID, media: [{ url: galleryUrl }] } as ProjectRecord
  const { preferences, saveProject } = setup(project)
  openSection('media')
  expect(host.querySelector('.media-editor-tile img')?.getAttribute('src')).toBe(galleryUrl)
  act(() => host.querySelector<HTMLButtonElement>('.media-editor [data-action="remove"]')!.click())
  expect(preferences.get().drafts[PROJECT_ID].value?.media).toBeUndefined()
  await submit()
  expect(saveProject).toHaveBeenCalledOnce()
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('media')
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('thumbnailCid')
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('thumbnailUrl')
  expect(saveProject.mock.calls[0][1]).toBe(PROJECT_ID)
})

it('omits invalid draft media and blocks publishing until an image upload finishes', async () => {
  const { preferences, saveProject } = setup()
  act(() => preferences.setDraft('new', {
    ...emptyDraft(), title: 'Title', summary: 'Summary', url: 'https://example.com',
    media: [{ url: 'http://example.com/invalid.png' }],
  }))
  let finish!: (cid: string) => void
  let finishThumb!: (cid: string) => void
  vi.mocked(saveMediaImage).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  vi.mocked(saveThumbnail).mockReturnValueOnce(new Promise(resolve => { finishThumb = resolve }))
  openSection('media')
  const picker = host.querySelector<HTMLInputElement>('.media-editor input[type="file"]')!
  const transfer = new DataTransfer()
  transfer.items.add(new File(['image'], 'gallery.png', { type: 'image/png' }))
  picker.files = transfer.files
  act(() => { picker.dispatchEvent(new Event('change', { bubbles: true })) })
  const publish = host.querySelector<HTMLButtonElement>('button[type="submit"]')!
  expect(publish.disabled).toBe(true)
  expect(host.querySelector<HTMLInputElement>('input[type="file"]')?.disabled).toBe(true)
  await submit()
  expect(saveProject).not.toHaveBeenCalled()
  const cid = 'a'.repeat(32)
  await act(async () => finish(cid))
  const item = { cid, thumb: 'b'.repeat(32) }
  expect(publish.disabled).toBe(true)
  await submit()
  expect(saveProject).not.toHaveBeenCalled()
  await act(async () => finishThumb(item.thumb))
  await vi.waitFor(() => expect(publish.disabled).toBe(false))
  expect(preferences.get().drafts.new.value?.media).toContainEqual(item)
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ media: [item] }), undefined)
})

it('previews the unsaved draft without submitting it', () => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute('open') }
  const { saveProject } = setup(undefined, { ...emptyDraft(), lang: 'en', title: 'Preview me', summary: 'Draft summary', url: 'https://example.com' })
  const button = [...host.querySelectorAll('button')].find(element => element.textContent === 'Preview')!
  act(() => button.click())
  const dialog = host.querySelector('dialog')!
  expect(dialog.textContent).toContain('Preview me')
  expect(dialog.textContent).toContain('Draft summary')
  act(() => dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click())
  expect(host.querySelector('dialog')).toBeNull()
  expect(saveProject).not.toHaveBeenCalled()
})

const recruitmentSwitch = () => host.querySelector<HTMLInputElement>('input[name="recruitment-enabled"]')!
const recruitmentRole = (role: string) => host.querySelector<HTMLButtonElement>(`.recruitment-editor .tag-suggestions button[value="${role}"]`)!
const roleInput = () => host.querySelector<HTMLInputElement>('.recruitment-editor .tag-input input')!
const roleKey = (key: string) => act(() => { roleInput().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })) })
const removeRole = (role: string) => act(() => host.querySelector<HTMLButtonElement>(`.recruitment-editor button[aria-label="Remove role “${role}”"]:not([disabled])`)!.click())

it('starts with recruitment off, persists the selected roles and text in the draft, and publishes them', async () => {
  const { preferences, saveProject } = setup()
  openSection('recruitment')
  expect(recruitmentSwitch().checked).toBe(false)
  expect(recruitmentRole('programmer')).toBeNull()
  expect(host.querySelector('.recruitment-editor .info-hint')).not.toBeNull()
  type(activePanel + ' input', 'Game')
  type(activePanel + ' textarea', 'Summary')
  openSection('recruitment')
  act(() => recruitmentSwitch().click())
  act(() => recruitmentRole('programmer').click())
  act(() => recruitmentRole('sound').click())
  act(() => recruitmentRole('tester').click())
  removeRole('Sound')
  type('.recruitment-editor .tag-input input', '  Level artist  ')
  roleKey('Enter')
  type('.recruitment-editor .tag-input input', 'Producer,Lighting')
  removeRole('Lighting')
  type('.recruitment-editor .tag-input input', 'プログラマー')
  roleKey('Enter')
  type('.recruitment-editor .tag-input input', 'producer')
  roleKey(',')
  type('.recruitment-editor .tag-input input', '美术')
  roleKey('Enter')
  type('textarea[name="recruitment-description"]', 'Looking for **collaborators**.')
  type('input[name="recruitment-contact"]', '  https://example.com/apply  ')
  const expected = { roles: ['programmer', 'tester', 'Level artist', 'Producer', 'graphics'], description: 'Looking for **collaborators**.', contact: 'https://example.com/apply' }
  expect(createLocalPreferences().get().drafts.new.value?.recruitment).toEqual({ ...expected, enabled: true, contact: '  https://example.com/apply  ' })
  act(() => recruitmentSwitch().click())
  expect(recruitmentRole('programmer')).toBeNull()
  act(() => recruitmentSwitch().click())
  expect(recruitmentRole('programmer').disabled).toBe(true)
  expect(recruitmentRole('tester').disabled).toBe(true)
  expect(recruitmentRole('sound').disabled).toBe(false)
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ recruitment: expected }), undefined)
  expect(preferences.get().drafts.new.value).toBeNull()
})

it('loads published recruitment into the editor and ends recruitment by omitting its field', async () => {
  const recruitment = { roles: ['graphics', 'other', 'Animator'], description: 'Artists wanted', contact: 'team@example.com' }
  const project = { ...projectFields, projectId: PROJECT_ID, recruitment } as ProjectRecord
  const { preferences, saveProject } = setup(project)
  openSection('recruitment')
  expect(recruitmentSwitch().checked).toBe(true)
  expect(recruitmentRole('graphics').disabled).toBe(true)
  expect(recruitmentRole('other')).toBeNull()
  expect([...host.querySelectorAll('.recruitment-editor .tag-chip > span')].map(chip => chip.textContent)).toEqual(['Graphics', 'Other', 'Animator'])
  expect(host.querySelector<HTMLInputElement>('input[name="recruitment-contact"]')?.value).toBe(recruitment.contact)
  act(() => recruitmentSwitch().click())
  expect(preferences.get().drafts[PROJECT_ID].value?.recruitment).toEqual({ ...recruitment, enabled: false })
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: project.title }), PROJECT_ID)
  expect(saveProject.mock.calls[0][0]).not.toHaveProperty('recruitment')
})

it('disables additional roles at the limit and allows removing and re-adding a role', () => {
  const { preferences } = setup(undefined, { ...emptyDraft(), recruitment: { enabled: true, roles: [], description: '' } })
  openSection('recruitment')
  type('.recruitment-editor .tag-input input', Array.from({ length: LIMITS.recruitmentRoles + 1 }, (_, i) => `Role ${i}`).join(','))
  expect(roleInput().maxLength).toBe(LIMITS.recruitmentRole)
  expect(roleInput().readOnly).toBe(true)
  expect(recruitmentRole('programmer').disabled).toBe(true)
  expect(preferences.get().drafts.new.value?.recruitment?.roles).toHaveLength(LIMITS.recruitmentRoles)
  removeRole('Role 0')
  expect(roleInput().readOnly).toBe(false)
  expect(recruitmentRole('programmer').disabled).toBe(false)
  act(() => recruitmentRole('programmer').click())
  expect(preferences.get().drafts.new.value?.recruitment?.roles.at(-1)).toBe('programmer')
  expect(roleInput().readOnly).toBe(true)
})

it('shows a recruitment preview from a stored draft and saves without a blank optional contact', async () => {
  const { saveProject } = setup(undefined, { ...emptyDraft(), title: 'Game', summary: 'Summary',
    recruitment: { enabled: true, roles: ['writer'], description: '**Join us**', contact: ' ' } })
  openSection('recruitment')
  expect(recruitmentSwitch().checked).toBe(true)
  type('.recruitment-editor .tag-input input', 'Sound')
  act(() => button('Preview').click())
  const dialog = host.querySelector('dialog')!
  expect(dialog.querySelector('.recruitment-description strong')?.textContent).toBe('Join us')
  expect(dialog.querySelector('.recruitment-details a.button')).toBeNull()
  expect([...dialog.querySelectorAll('.recruitment-details .work-tags li')].map(li => li.textContent)).toEqual(['Writer', 'Sound'])
  expect(saveProject).not.toHaveBeenCalled()
  act(() => dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click())
  await submit()
  expect(saveProject.mock.calls[0][0].recruitment).toEqual({ roles: ['writer', 'sound'], description: '**Join us**' })
})

const visibilityButtons = () => [...host.querySelectorAll<HTMLButtonElement>('[role="group"][aria-labelledby$="-visibility"] button')]
const groupView = (groupId: string, name: string) => ({ record: { groupId, name }, owner: 'did:key:self', members: ['did:key:self'], invited: [], declined: [] })
const GROUP_A = '190b17ef-7ad2-43e4-b374-351e89cc5c46'
const GROUP_B = '190b17ef-7ad2-43e4-b374-351e89cc5c47'
function setupVisibility(groups: ReturnType<typeof groupView>[], project?: ProjectRecord, draft: Partial<Draft> = {}) {
  const preferences = createLocalPreferences()
  if (!project) preferences.setDraft('new', { ...emptyDraft(), title: 'Title', summary: 'Summary', ...draft })
  const saveProject = vi.fn<Runtime['saveProject']>(async () => PROJECT_ID)
  const runtime = {
    preferences, saveProject, getSelf: () => ({ id: 'did:key:self' }), displayNameFor: () => 'Me',
    getCatalog: () => ({ groups: new Map(groups.map(group => [group.record.groupId, group])), profiles: new Map() }),
    presence: { startDeveloping: () => () => {} },
  } as unknown as Runtime
  function Harness() {
    const [, refresh] = useState(0)
    useEffect(() => preferences.subscribe(() => refresh(value => value + 1)), [])
    return <LanguageContext.Provider value="en"><ProjectForm runtime={runtime} project={project} /></LanguageContext.Provider>
  }
  act(() => render(<Harness />, host))
  return { preferences, saveProject }
}

it('posts publicly by default and lets members limit a work to members', async () => {
  const { preferences, saveProject } = setupVisibility([])
  const [everyone, members, group] = visibilityButtons()
  expect(visibilityButtons().map(button => button.textContent)).toEqual(['Everyone', 'Members only', 'Group only'])
  expect(everyone.getAttribute('aria-pressed')).toBe('true')
  expect(group.disabled).toBe(true)
  expect(host.textContent).toContain(messages.en.visibility.needsGroup)
  act(() => members.click())
  expect(members.getAttribute('aria-pressed')).toBe('true')
  expect(createLocalPreferences().get().drafts.new.value?.visibility).toBe('members')
  await submit()
  expect(saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ visibility: 'members' }), undefined)
  preferences.setDraft('new', { ...emptyDraft(), title: 'Title', summary: 'Summary' })
})

it('requires a group for a group-only work and picks the only one by itself', async () => {
  const { saveProject } = setupVisibility([groupView(GROUP_A, 'Moon'), groupView(GROUP_B, 'Sun')])
  act(() => visibilityButtons()[2].click())
  await submit()
  expect(saveProject).not.toHaveBeenCalled()
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(messages.en.visibility.missingGroup)
  act(() => render(null, host))
  localStorage.clear()

  const single = setupVisibility([groupView(GROUP_A, 'Moon')])
  act(() => visibilityButtons()[2].click())
  await submit()
  expect(single.saveProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ visibility: 'group', groupId: GROUP_A }), undefined)
})

it('never turns a group-only work public because its author left the group', async () => {
  const project = { ...projectFields, projectId: PROJECT_ID, visibility: 'group', groupId: GROUP_A } as ProjectRecord
  const { saveProject } = setupVisibility([groupView(GROUP_B, 'Sun')], project)
  expect(visibilityButtons()[2].getAttribute('aria-pressed')).toBe('true')
  await submit()
  expect(saveProject).not.toHaveBeenCalled()
})

it('says that limiting a public work does not take back what was already public', () => {
  setupVisibility([], { ...projectFields, projectId: PROJECT_ID } as ProjectRecord)
  expect(host.textContent).not.toContain(messages.en.visibility.alreadyPublic)
  act(() => visibilityButtons()[1].click())
  expect(host.textContent).toContain(messages.en.visibility.alreadyPublic)
})

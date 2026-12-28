import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ROOT_ADMIN_DIDS } from '../config'
import { LanguageContext, messages } from '../i18n'
import type { Language } from '../i18n'
import { catalogReplica } from '../lib/mistClient'
import { createNetwork } from '../lib/network'
import { createRuntime } from '../lib/runtime'
import type { Runtime } from '../lib/runtime'
import { approve, identities, PROJECT_ID, upsert } from '../test/fixtures'
import { ProjectReactions } from './ProjectReactions'
import { ProjectReviews } from './ProjectReviews'

vi.mock('../config', async importOriginal => ({
  ...await importOriginal<typeof import('../config')>(), ROOT_ADMIN_DIDS: [],
}))
vi.mock('../lib/mistClient', () => ({
  createIdentityRecovery: () => ({ start: vi.fn(), setPeerAvailable: vi.fn(), dispose: vi.fn() }),
  catalogReplica: { read: vi.fn(), write: vi.fn() },
  opfsReplica: () => ({ read: async () => null, write: async () => {} }),
  addBlob: vi.fn(), getBlob: vi.fn(), pinBlob: vi.fn(), isPinnedBlob: vi.fn(async () => false),
}))
vi.mock('../lib/network', () => ({
  createNetwork: vi.fn(() => ({ start: vi.fn(), send: vi.fn(), sendProfile: vi.fn(), isWriter: () => false, dispose: vi.fn() })),
}))
vi.mock('../lib/vault/controllers', () => ({ createSharedVault: () => ({ panel: { getView: () => ({ status: 'upToDate' }), subscribe: () => () => {} }, dispose: vi.fn() }) }))

const CATALOG_KEY = 'gdm-world:catalog:v1'
let host: HTMLDivElement
let runtime: Runtime
let fallbackFails: boolean

beforeEach(async () => {
  localStorage.clear()
  vi.clearAllMocks()
  fallbackFails = false
  vi.mocked(catalogReplica.read).mockResolvedValue(null)
  vi.mocked(catalogReplica.write).mockResolvedValue()
  const real = localStorage
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => real.getItem(key),
    removeItem: (key: string) => real.removeItem(key),
    clear: () => real.clear(),
    setItem(key: string, value: string) {
      if (fallbackFails && key === CATALOG_KEY) throw new DOMException('Full', 'QuotaExceededError')
      real.setItem(key, value)
    },
  })
  const [root, author] = await identities()
  ROOT_ADMIN_DIDS.splice(0, Infinity, root.did)
  runtime = await createRuntime()
  const { receive } = vi.mocked(createNetwork).mock.calls.at(-1)![0]
  receive([await approve(root, author, 'member', 1), await approve(root, runtime.identity, 'member', 1), await upsert(author)], false)
  host = document.body.appendChild(document.createElement('div'))
})
afterEach(() => {
  act(() => render(null, host))
  host.remove()
  runtime.dispose()
  vi.unstubAllGlobals()
  localStorage.clear()
})

function failStorage(primary: boolean, fallback: boolean) {
  if (primary) vi.mocked(catalogReplica.write).mockRejectedValue(new Error('OPFS denied'))
  else vi.mocked(catalogReplica.write).mockResolvedValue()
  fallbackFails = fallback
}
function show(language: Language = 'ja') {
  const draw = () => render(<LanguageContext.Provider value={language}>
    <ProjectReviews projectId={PROJECT_ID} runtime={runtime} />
    <ProjectReactions projectId={PROJECT_ID} runtime={runtime} />
  </LanguageContext.Provider>, host)
  act(draw)
  runtime.subscribe(() => act(draw))
}
const input = () => host.querySelector<HTMLTextAreaElement>('.review-composer textarea')!
const warning = () => host.querySelector('.save-warning')
const reviews = () => runtime.getCatalog().reviews.get(PROJECT_ID) ?? []
const type = (text: string) => act(() => { input().value = text; input().dispatchEvent(new InputEvent('input', { bubbles: true })) })
const click = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click())
const settled = () => vi.waitFor(() => expect(input().disabled).toBe(false))
async function send(text: string) {
  type(text)
  await click('.review-send')
  await settled()
}
const stored = () => localStorage.getItem(CATALOG_KEY) ?? ''

it.each(['ja', 'en', 'zh'] as const)('warns in %s and keeps the review text when neither storage takes it', async language => {
  show(language)
  failStorage(true, true)
  await send('Loved it')
  expect(warning()?.querySelector('[role="alert"]')?.textContent).toBe(messages[language].localSave.review)
  expect(warning()?.querySelector('button')?.textContent).toBe(messages[language].localSave.retry)
  expect(input().value).toBe('Loved it')
  expect(stored()).not.toContain('Loved it')
})

it.each([['primary', true, false], ['fallback', false, true]] as const)('sends as usual when only the %s storage fails', async (_, primary, fallback) => {
  show()
  failStorage(primary, fallback)
  await send('Loved it')
  expect(warning()).toBeNull()
  expect(host.querySelector('.error')).toBeNull()
  expect(input().value).toBe('')
  expect(reviews()).toHaveLength(1)
  await act(() => runtime.setReaction(PROJECT_ID, '👍', true))
  await click('.reaction-chip')
  await vi.waitFor(() => expect(host.querySelector('.reaction-chip')).toBeNull())
  expect(warning()).toBeNull()
})

it('retries the save without posting the review twice', async () => {
  show()
  failStorage(true, true)
  await send('Loved it')
  const [posted] = reviews()
  await click('.save-warning button')
  await settled()
  expect(warning()).not.toBeNull()
  expect(input().value).toBe('Loved it')
  failStorage(true, false)
  await click('.review-send')
  await vi.waitFor(() => expect(warning()).toBeNull())
  expect(input().value).toBe('')
  expect(reviews()).toEqual([posted])
  expect(stored()).toContain('Loved it')
})

it('updates the unsaved review when its text was changed before retrying', async () => {
  show()
  failStorage(true, true)
  await send('Loved it')
  const [posted] = reviews()
  type('Loved it a lot')
  failStorage(true, false)
  await click('.save-warning button')
  await vi.waitFor(() => expect(warning()).toBeNull())
  expect(reviews()).toEqual([expect.objectContaining({ reviewId: posted.reviewId, text: 'Loved it a lot' })])
  expect(input().value).toBe('')
})

it('keeps an edited review open with its text until it is saved', async () => {
  show()
  await send('First')
  await click('.review-controls button')
  const editor = () => host.querySelector<HTMLTextAreaElement>('.review-item textarea')
  act(() => { editor()!.value = 'Second'; editor()!.dispatchEvent(new InputEvent('input', { bubbles: true })) })
  failStorage(true, true)
  await click('.review-item .review-send')
  await vi.waitFor(() => expect(warning()).not.toBeNull())
  expect(editor()?.value).toBe('Second')
  failStorage(false, false)
  await vi.waitFor(() => expect(editor()?.disabled).toBe(false))
  await click('.save-warning button')
  await vi.waitFor(() => expect(editor()).toBeNull())
  expect(reviews().map(review => review.text)).toEqual(['Second'])
})

it.each(['ja', 'en', 'zh'] as const)('warns in %s about an unsaved reaction until a retry succeeds', async language => {
  await runtime.setReaction(PROJECT_ID, '👍', true)
  show(language)
  failStorage(true, true)
  await click('.reaction-chip')
  await vi.waitFor(() => expect(warning()?.querySelector('[role="alert"]')?.textContent).toBe(messages[language].localSave.reaction))
  failStorage(false, true)
  await vi.waitFor(() => expect(warning()?.querySelector('button')?.getAttribute('aria-disabled')).toBe('false'))
  await click('.save-warning button')
  await vi.waitFor(() => expect(warning()).toBeNull())
})

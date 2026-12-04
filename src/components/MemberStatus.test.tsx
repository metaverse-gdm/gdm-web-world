import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { LanguageContext } from '../i18n'
import type { Language } from '../i18n'
import { deriveCatalog, projectGroup, projectReactions } from '../lib/catalogStore'
import { DAY_MS } from '../lib/delegation'
import { initLastVisit } from '../lib/lastVisit'
import { createLocalPreferences } from '../lib/localPreferences'
import type { Runtime } from '../lib/runtime'
import { makeWire } from '../lib/wires'
import type { CatalogRecord, StatusFields } from '../lib/wires'
import { approve, identities, PROJECT_ID, upsert } from '../test/fixtures'
import { GardenPage } from './GardenPage'
import { PersonStatus, StatusMenuButton } from './MemberStatus'
import { PeoplePage } from './PeoplePage'

let host: HTMLDivElement | undefined
let stopVisit: (() => void) | undefined
afterEach(() => {
  if (host) { act(() => render(null, host!)); host.remove(); host = undefined }
  stopVisit?.()
  stopVisit = undefined
  localStorage.clear()
  vi.restoreAllMocks()
})

async function setup(statuses: (now: number) => [number, StatusFields & { setAt: number }][] = () => []) {
  const people = await identities()
  const [viewer, author, reviewer] = people
  const now = Date.now()
  const records: CatalogRecord[] = await Promise.all([
    approve(viewer, author, 'member', now - 100000),
    approve(viewer, reviewer, 'member', now - 100000),
    makeWire(viewer, { type: 'gdmw:profile', displayName: '私', updatedAt: now - 100000 }),
    makeWire(author, { type: 'gdmw:profile', displayName: '桜', updatedAt: now - 100000 }),
    makeWire(reviewer, { type: 'gdmw:profile', displayName: '楓', updatedAt: now - 100000 }),
    upsert(author, { createdAt: now - 10000, updatedAt: now - 5000 }),
    makeWire(reviewer, { type: 'gdmw:review', projectId: PROJECT_ID, reviewId: crypto.randomUUID(), text: 'Nice!', createdAt: now - 1000, updatedAt: now - 1000 }),
    ...statuses(now).map(([index, fields]) => makeWire(people[index], { type: 'gdmw:status', ...fields })),
  ])
  const catalog = deriveCatalog(records, [viewer.did], now)
  const setStatus = vi.fn<(fields: StatusFields) => Promise<void>>(async () => {})
  const runtime = {
    getNetwork: () => ({ status: 'joined', peers: 1 }),
    scopeVault: { getView: () => ({ status: 'upToDate' }), subscribe: () => () => {} },
    getCatalog: () => catalog, getSelf: () => ({ id: viewer.did }), setStatus,
    getPresence: () => undefined,
    displayNameFor: () => undefined, subscribe: () => () => {}, preferences: createLocalPreferences(),
    groupFor: (project: Parameters<typeof projectGroup>[1]) => projectGroup(catalog, project),
    trackProject: vi.fn(), getProjectReactions: (id: string) => projectReactions(catalog, id, viewer.did),
  } as unknown as Runtime
  stopVisit = initLastVisit()
  host = document.body.appendChild(document.createElement('div'))
  return { host, runtime, setStatus, people, now }
}
const show = (node: preact.ComponentChild, language: Language = 'ja') =>
  act(() => render(<LanguageContext.Provider value={language}>{node}</LanguageContext.Provider>, host!))
const badgeFor = (root: ParentNode, name: string) =>
  [...root.querySelectorAll('.garden-member-card, .garden-presence-chip')].find(card => card.querySelector('.garden-member-name')?.textContent === name)
    ?.querySelector('.garden-activity')

it('shows an unexpired status instead of derived activity, and activity again once it expires', async () => {
  const { host, runtime } = await setup(now => [
    [2, { preset: 'composing', text: 'BGM作ってる', setAt: now - 500, expiresAt: now + DAY_MS }],
    [1, { preset: 'recruiting', setAt: now - 3000, expiresAt: now - 2000 }],
  ])
  show(<GardenPage runtime={runtime} />)
  for (const root of [host.querySelector('.garden-hero')!, host.querySelector('.garden-member-row')!]) {
    const status = badgeFor(root, '楓')!
    expect(status.classList.contains('member-status')).toBe(true)
    expect(status.textContent).toBe('音楽制作中: BGM作ってる')
    expect(status.getAttribute('title')).toBe('音楽制作中 · BGM作ってる')
    expect(badgeFor(root, '桜')?.textContent).toBe('制作中')
  }
  show(<PeoplePage runtime={runtime} />, 'en')
  expect(badgeFor(host, '楓')?.textContent).toBe('Making music: BGM作ってる')
  expect(badgeFor(host, '桜')?.getAttribute('data-activity')).toBe('developing')
})

it('shows a preset label alone, custom text with a generic icon, and nothing for others without a status', async () => {
  const { host, runtime, people } = await setup(now => [[1, { preset: 'playing', setAt: now - 10 }], [2, { text: '旅行中', setAt: now - 10 }]])
  show(<PersonStatus did={people[1].did} runtime={runtime} editable={false} />, 'zh')
  expect(host.textContent).toBe('试玩新作中')
  expect(host.querySelector('button')).toBeNull()
  show(<PersonStatus did={people[2].did} runtime={runtime} editable={false} />)
  expect(host.querySelector('.member-status')?.getAttribute('data-status')).toBe('custom')
  expect(host.textContent).toBe('旅行中')
  show(<PersonStatus did={people[0].did} runtime={runtime} editable={false} />)
  expect(host.innerHTML).toBe('')
})

it('edits your status: toggles presets, counts characters, picks an expiry and saves', async () => {
  const { host, runtime, setStatus, people } = await setup()
  show(<PersonStatus did={people[0].did} runtime={runtime} editable />)
  const trigger = host.querySelector<HTMLButtonElement>('.person-status button')!
  expect(trigger.getAttribute('aria-label')).toBe('ステータスを編集')
  expect(trigger.textContent).toBe('ステータスを設定')
  act(() => trigger.click())
  const dialog = host.querySelector<HTMLDialogElement>('dialog.status-dialog')!
  expect(dialog.open).toBe(true)
  expect(dialog.querySelector('h2')?.textContent).toBe('ステータス')
  const save = [...dialog.querySelectorAll<HTMLButtonElement>('.actions button')].find(button => button.textContent === '保存')!
  const clear = [...dialog.querySelectorAll<HTMLButtonElement>('.actions button')].find(button => button.textContent === 'クリア')!
  expect(save.disabled).toBe(true)
  expect(clear.disabled).toBe(true)

  const preset = (label: string) => [...dialog.querySelectorAll<HTMLButtonElement>('.status-preset')].find(button => button.textContent === label)!
  expect(dialog.querySelectorAll('.status-preset')).toHaveLength(6)
  act(() => preset('仲間募集中').click())
  expect(preset('仲間募集中').getAttribute('aria-pressed')).toBe('true')
  act(() => preset('ゲーム開発中').click())
  expect(preset('仲間募集中').getAttribute('aria-pressed')).toBe('false')
  act(() => preset('ゲーム開発中').click())
  expect(preset('ゲーム開発中').getAttribute('aria-pressed')).toBe('false')
  act(() => preset('ゲーム開発中').click())

  const input = dialog.querySelector<HTMLInputElement>('input')!
  expect(input.placeholder).toBe('いまの気分やしていること')
  const type = (value: string) => act(() => { input.value = value; input.dispatchEvent(new InputEvent('input', { bubbles: true })) })
  type('あ'.repeat(25))
  expect(dialog.querySelector('.status-count')?.textContent).toBe('25/24')
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(save.disabled).toBe(true)
  type(' 締切前！ ')
  expect(dialog.querySelector('.status-count')?.textContent).toBe('4/24')
  expect(save.disabled).toBe(false)

  const expiry = (label: string) => [...dialog.querySelectorAll<HTMLButtonElement>('.status-expiry-switcher button')].find(button => button.textContent === label)!
  expect(expiry('今日だけ').getAttribute('aria-pressed')).toBe('true')
  act(() => expiry('1週間').click())
  expect(expiry('1週間').getAttribute('aria-pressed')).toBe('true')
  const before = Date.now()
  await act(async () => { save.click() })
  await act(async () => {})
  expect(setStatus).toHaveBeenCalledOnce()
  const fields = setStatus.mock.calls[0][0]
  expect(fields).toMatchObject({ preset: 'developing', text: '締切前！' })
  expect(fields.expiresAt! - before).toBeGreaterThanOrEqual(7 * DAY_MS - 1000)
  expect(host.querySelector('dialog.status-dialog')).toBeNull()
})

it('prefills the current status, clears it and closes with Escape', async () => {
  const { host, runtime, setStatus, people } = await setup(now => [[0, { preset: 'resting', text: '昼寝', setAt: now - 10 }]])
  show(<StatusMenuButton did={people[0].did} runtime={runtime} onOpen={() => {}} />)
  expect(host.querySelector('button')?.getAttribute('aria-label')).toBe('ステータスを編集: 昼寝')
  show(<PersonStatus did={people[0].did} runtime={runtime} editable />)
  act(() => host.querySelector<HTMLButtonElement>('.person-status button')!.click())
  let dialog = host.querySelector<HTMLDialogElement>('dialog.status-dialog')!
  expect(dialog.querySelector('.status-preset[aria-pressed="true"]')?.textContent).toBe('ひと休み中')
  expect(dialog.querySelector('input')?.value).toBe('昼寝')
  expect(dialog.querySelector('.status-expiry-switcher [aria-pressed="true"]')?.textContent).toBe('なし')
  act(() => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })) })
  expect(host.querySelector('dialog.status-dialog')).toBeNull()
  expect(setStatus).not.toHaveBeenCalled()

  act(() => host.querySelector<HTMLButtonElement>('.person-status button')!.click())
  dialog = host.querySelector<HTMLDialogElement>('dialog.status-dialog')!
  await act(async () => { [...dialog.querySelectorAll<HTMLButtonElement>('.actions button')].find(button => button.textContent === 'クリア')!.click() })
  expect(setStatus).toHaveBeenCalledExactlyOnceWith({})
})

it('prompts to set a status in the avatar menu row when none is set', async () => {
  const { host, runtime, people } = await setup()
  const onOpen = vi.fn()
  show(<StatusMenuButton did={people[0].did} runtime={runtime} onOpen={onOpen} />, 'en')
  const button = host.querySelector<HTMLButtonElement>('.header-status')!
  expect(button.textContent).toBe('Set a status')
  act(() => button.click())
  expect(onOpen).toHaveBeenCalledOnce()
})

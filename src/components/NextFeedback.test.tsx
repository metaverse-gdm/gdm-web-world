import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DidIdentity } from '../crypto/didIdentity'
import { LanguageContext, messages } from '../i18n'
import { confirmAdultAge } from '../lib/adultContent'
import { deriveCatalog } from '../lib/catalogStore'
import { LocalSaveError } from '../lib/localSaveError'
import { NEXT_FEEDBACK_LIMIT } from '../lib/nextFeedback'
import type { Runtime } from '../lib/runtime'
import { makeWire, MEMBERS_SCOPE, openedProject } from '../lib/wires'
import type { CatalogRecord } from '../lib/wires'
import { approve, identities, PROJECT_ID, projectFields, upsert } from '../test/fixtures'
import { ProjectReviews } from './ProjectReviews'

const HOUR = 60 * 60_000
const NOW = Date.UTC(2026, 11, 28, 9)
const GROUP = '7f1b1a3e-6f5b-4c0e-9d43-0f6f0a1f3a10'
let host: HTMLDivElement
let root: DidIdentity, author: DidIdentity, viewer: DidIdentity, other: DidIdentity
let records: CatalogRecord[]
let saveReview: ReturnType<typeof vi.fn>
let network: { status: string; peers: number; caughtUp?: true }
let retryLocalSave: ReturnType<typeof vi.fn>

beforeEach(async () => {
  localStorage.clear()
  network = { status: 'joined', peers: 1, caughtUp: true }
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  [root, author, viewer, other] = await identities()
  records = [await approve(root, author, 'member', 1), await approve(root, viewer, 'member', 1), await approve(root, other, 'member', 1),
    await upsert(author, { title: 'Just reviewed', createdAt: NOW - HOUR, updatedAt: NOW - HOUR })]
})
afterEach(() => {
  act(() => render(null, host))
  host.remove()
  vi.useRealTimers()
  localStorage.clear()
})

async function add(title: string, age = HOUR, overrides: Parameters<typeof upsert>[1] = {}, by = author) {
  const projectId = crypto.randomUUID()
  records.push(await upsert(by, { title, projectId, createdAt: NOW - age, updatedAt: NOW - age, ...overrides }))
  return projectId
}
const review = (by: DidIdentity, projectId: string, text = 'Nice') =>
  makeWire(by, { type: 'gdmw:review', projectId, reviewId: crypto.randomUUID(), text, createdAt: NOW, updatedAt: NOW })
const react = (projectId: string, active: boolean, updatedAt: number) =>
  makeWire(other, { type: 'gdmw:reaction', projectId, emoji: '🔥', active, updatedAt })
const sealed = { groupId: GROUP, keyId: 'a'.repeat(32), iv: 'A'.repeat(16), data: 'A'.repeat(32) }

function show() {
  host = document.body.appendChild(document.createElement('div'))
  // Every key is at hand, so only the viewer's permission decides what the catalog holds.
  const catalog = () => deriveCatalog(records, [root.did], NOW, undefined, undefined, {
    self: viewer.did,
    project: record => openedProject(record, { ...projectFields, title: record.sealed.groupId === MEMBERS_SCOPE ? 'Members only' : 'Other group' }),
    review: () => undefined,
  })
  saveReview = vi.fn(async (projectId: string, text: string) => { records.push(await review(viewer, projectId, text)) })
  retryLocalSave = vi.fn(async () => {})
  const runtime = { getCatalog: catalog, getNetwork: () => network,
    scopeVault: { getView: () => ({ status: 'upToDate' }), subscribe: () => () => {} }, getSelf: () => ({ id: viewer.did }), saveReview, retryLocalSave,
    displayNameFor: (did: string) => did === author.did ? 'Team Sakura' : undefined, hasPendingApprovalRequest: () => false } as unknown as Runtime
  const draw = () => act(() => render(<LanguageContext.Provider value="en">
    <ProjectReviews projectId={PROJECT_ID} runtime={runtime} />
  </LanguageContext.Provider>, host))
  draw()
  return draw
}
const panel = () => host.querySelector('.next-feedback')
const titles = () => [...host.querySelectorAll('.next-feedback a')].map(link => link.textContent)
async function send(selector = '.review-composer') {
  const input = host.querySelector<HTMLTextAreaElement>(`${selector} textarea`)!
  act(() => { input.value = 'Loved it'; input.dispatchEvent(new InputEvent('input', { bubbles: true })) })
  await act(async () => host.querySelector<HTMLButtonElement>(`${selector} .review-send`)!.click())
  await vi.waitFor(() => expect(host.querySelector<HTMLTextAreaElement>('.review-composer textarea')!.disabled).toBe(false))
}

it('offers new works without any response only after a message is sent, linking to their feedback form', async () => {
  const id = await add('Waiting')
  show()
  expect(panel()).toBeNull()
  await send()
  expect(saveReview).toHaveBeenCalledOnce()
  expect(panel()?.textContent).toContain(messages.en.nextFeedback.title)
  expect(panel()?.textContent).toContain('Team Sakura')
  expect(titles()).toEqual(['Waiting'])
  expect(panel()!.querySelector('a')!.getAttribute('href')).toBe(`#/p/${id}/feedback`)
})

it('keeps the message just sent directly below the form and in view, above the panel and older messages', async () => {
  await add('Waiting')
  records.push(await makeWire(other, { type: 'gdmw:review', projectId: PROJECT_ID, reviewId: crypto.randomUUID(), text: 'Older', createdAt: NOW - HOUR, updatedAt: NOW - HOUR }))
  const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
  show()
  expect(scrolled).not.toHaveBeenCalled()
  await send()
  const [mine, next, older] = host.querySelectorAll('.review-list > li')
  expect(mine.querySelector('.review-text')?.textContent).toBe('Loved it')
  expect(next.contains(panel())).toBe(true)
  expect(older.querySelector('.review-text')?.textContent).toBe('Older')
  expect(host.querySelectorAll('.next-feedback')).toHaveLength(1)
  expect(scrolled.mock.contexts).toEqual([mine])
  scrolled.mockRestore()
})

it('leaves out own, answered and older works, and shows nothing when none remain', async () => {
  await add('Own', HOUR, {}, viewer)
  await add('Old', 168 * HOUR + 1)
  records.push(await review(viewer, await add('Already sent')), await review(other, await add('Reviewed')), await react(await add('Reacted'), true, NOW))
  const draw = show()
  await send()
  expect(host.querySelector('.review-text')?.textContent).toBe('Loved it')
  expect(panel()).toBeNull()

  await add('Nearly old', 167 * HOUR)
  const withdrawn = await add('Reaction withdrawn')
  records.push(await react(withdrawn, true, NOW - 2), await react(withdrawn, false, NOW - 1))
  draw()
  expect(titles()).toEqual(['Reaction withdrawn', 'Nearly old'])
  records.push(await review(other, withdrawn))
  draw()
  expect(titles()).toEqual(['Nearly old'])
})

it('never offers a limited work the viewer cannot read, nor one with a message still locked', async () => {
  const limited = async (groupId: string) => {
    const projectId = crypto.randomUUID()
    records.push(await makeWire(author, { type: 'gdmw:project-sealed', projectId, createdAt: NOW - HOUR, updatedAt: NOW - HOUR, rev: 1, sealed: { ...sealed, groupId } }))
    return projectId
  }
  const hidden = await limited(GROUP)
  const readable = await limited(MEMBERS_SCOPE)
  const draw = show()
  await send()
  expect(titles()).toEqual(['Members only'])
  expect(panel()?.textContent).toContain(messages.en.visibility.members)
  expect(host.innerHTML).not.toContain(hidden)

  records.push(await makeWire(other, { type: 'gdmw:review-sealed', projectId: readable, reviewId: crypto.randomUUID(),
    createdAt: NOW, updatedAt: NOW, sealed: { ...sealed, groupId: MEMBERS_SCOPE } }))
  draw()
  expect(panel()).toBeNull()
})

it('follows the viewer’s choice about adult works', async () => {
  await add('Adult', HOUR, { contentRating: 'adult' })
  show()
  await send()
  expect(panel()).toBeNull()
  act(() => confirmAdultAge('blur'))
  expect(titles()).toEqual(['Adult'])
  expect(panel()?.querySelector('.adult-badge')).not.toBeNull()
})

it('keeps to a few works, newest first', async () => {
  for (let index = NEXT_FEEDBACK_LIMIT + 1; index > 0; index--) await add(`Work ${index}`, index * HOUR)
  show()
  await send()
  expect(titles()).toEqual(['Work 1', 'Work 2', 'Work 3'])
})

it('does not appear for an edit, a failure, or before the message is saved on this device', async () => {
  await add('Waiting')
  records.push(await review(viewer, PROJECT_ID))
  show()
  act(() => host.querySelector<HTMLButtonElement>('.review-controls .icon-button')!.click())
  await send('.review-item .review-composer')
  expect(saveReview).toHaveBeenCalledOnce()
  expect(panel()).toBeNull()

  saveReview.mockRejectedValueOnce(new Error('Failed'))
  await send()
  expect(panel()).toBeNull()

  saveReview.mockRejectedValueOnce(new LocalSaveError(crypto.randomUUID()))
  await send()
  expect(host.querySelector('.save-warning')).not.toBeNull()
  expect(panel()).toBeNull()
  await act(async () => host.querySelector<HTMLButtonElement>('.save-warning button')!.click())
  await vi.waitFor(() => expect(titles()).toEqual(['Waiting']))
})

it('still offers a work that only its own circle has answered, but not one the viewer has answered', async () => {
  records.push(
    await makeWire(author, { type: 'gdmw:group-upsert', groupId: GROUP, name: 'Moon', members: [author.did, other.did, viewer.did], createdAt: 2, updatedAt: 2, rev: 1 }),
    await makeWire(other, { type: 'gdmw:group-membership', groupId: GROUP, joined: true, updatedAt: 3 }),
    await makeWire(viewer, { type: 'gdmw:group-membership', groupId: GROUP, joined: true, updatedAt: 3 }),
    await review(other, await add('Answered inside')), await review(viewer, await add('Answered by me')))
  show()
  await send()
  expect(titles()).toEqual(['Answered inside'])
})

it('offers nothing while announced history is still missing, then appears once it has arrived', async () => {
  const waiting = await add('Waiting')
  network = { status: 'joined', peers: 1 }
  const draw = show()
  await send()
  expect(panel()).toBeNull()
  network = { status: 'joined', peers: 1, caughtUp: true }
  draw()
  expect(titles()).toEqual(['Waiting'])
  expect(panel()!.hasAttribute('data-held')).toBe(false)
  network = { status: 'joined', peers: 1 }
  draw()
  expect(panel()!.hasAttribute('data-held')).toBe(true)
  records.push(await review(other, (await add('Answered meanwhile'))), await review(other, waiting))
  network = { status: 'joined', peers: 1, caughtUp: true }
  draw()
  expect(panel()).toBeNull()
})

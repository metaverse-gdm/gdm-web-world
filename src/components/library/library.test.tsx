import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useHashRoute } from '../../hooks/useHashRoute'
import { LanguageContext, messages } from '../../i18n'
import { writeZip } from '../../lib/library/zip'
import type { Runtime } from '../../lib/runtime'
import { MEMBERS_SCOPE } from '../../lib/wires'
import { GROUP_ID, libraryWorld } from '../../test/library'
import { ToastContext } from '../Toast'
import { resetBoard } from './BoardPage'
import { LibraryPage } from './LibraryPage'
import type { LibraryRoute } from './LibraryPage'
import { formatText } from './ThreadComposer'

const blobs = vi.hoisted(() => new Map<string, Uint8Array>())
vi.mock('../../lib/mistClient', async original => ({
  ...await original<typeof import('../../lib/mistClient')>(),
  pinBlob: vi.fn(async (_name: string, bytes: Uint8Array) => {
    const cid = `b${'a'.repeat(51)}${'cdefghijkl'[blobs.size]}`
    blobs.set(cid, bytes)
    return cid
  }),
  getBlob: vi.fn(async (cid: string) => blobs.get(cid)!),
}))

const t = messages.en.library
const make = messages.en.libraryMake
const encode = (text: string) => new TextEncoder().encode(text)
const skillZip = (name: string) => writeZip([{ path: 'SKILL.md', bytes: encode(`---\nname: ${name}\ndescription: Steps\n---\nx`) }])
let host: HTMLDivElement
let stop: (() => void) | undefined
let world: Awaited<ReturnType<typeof libraryWorld>>
const toast = vi.fn()
const all = <T extends HTMLElement = HTMLElement>(selector: string) => [...host.querySelectorAll<T>(selector)]
const one = <T extends HTMLElement = HTMLElement>(selector: string) => {
  const found = host.querySelector<T>(selector)
  if (!found) throw new Error(`missing ${selector}`)
  return found
}
/** A button or link by its accessible name. */
function named(name: string, root: ParentNode = host) {
  const found = [...root.querySelectorAll<HTMLElement>('button, a')].find(element => (element.getAttribute('aria-label') ?? element.textContent) === name)
  if (!found) throw new Error(`missing "${name}"`)
  return found as HTMLButtonElement
}
const click = (element: HTMLElement) => act(() => element.click())
const type = (element: HTMLInputElement | HTMLTextAreaElement, value: string) => act(() => {
  element.value = value
  element.dispatchEvent(new Event('input', { bubbles: true }))
})
const key = (element: HTMLElement, name: string) => act(() => { element.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })) })
/** Flushes what has rendered before every look. */
const until = (check: () => void) => vi.waitFor(async () => { await act(async () => {}); check() })
const rows = () => all('.library-row-main > a').map(link => link.textContent)

function Shell({ runtime }: { runtime: Runtime }) {
  const { route } = useHashRoute()
  return <LibraryPage key={route.page} runtime={runtime} page={route.page as LibraryRoute} threadId={route.id} />
}
function show(runtime: Runtime, hash = '#/library') {
  stop?.()
  history.replaceState(null, '', hash)
  const draw = () => render(<LanguageContext.Provider value="en"><ToastContext.Provider value={toast}><Shell runtime={runtime} /></ToastContext.Provider></LanguageContext.Provider>, host)
  stop = runtime.subscribe(draw)
  act(draw)
}

beforeEach(async () => {
  blobs.clear()
  localStorage.clear()
  resetBoard()
  toast.mockClear()
  host = document.body.appendChild(document.createElement('div'))
  world = await libraryWorld()
})
afterEach(() => {
  stop?.()
  act(() => render(null, host))
  host.remove()
  history.replaceState(null, '', '#/')
  vi.restoreAllMocks()
})

it('filters the board and keeps the play button\'s place', async () => {
  const { alice, bob, projectId } = world
  await alice.runtime.library.createThread({ kind: 'guide', title: 'Farm route', text: 'x', projectId })
  await bob.runtime.library.createThread({ kind: 'question', title: 'Meeting time', text: 'x', groupId: GROUP_ID })
  show(alice.runtime)
  // The group's key reaches this device after the thread.
  await until(() => expect(rows()).toHaveLength(2))
  expect(one('.library-play').hasAttribute('data-hidden')).toBe(true)

  click(all<HTMLButtonElement>('.library-tile')[3])
  expect(rows()).toEqual(['Farm route'])
  expect(one<HTMLAnchorElement>('a.library-play').href).toBe('https://example.com/play')
  click(named(t.kinds.question))
  expect(rows()).toEqual([])
  click(all<HTMLButtonElement>('.library-tile')[0])
  expect(rows()).toEqual(['Meeting time'])
  click(named(t.all))
  type(one<HTMLInputElement>('input[type="search"]'), 'route')
  expect(rows()).toEqual(['Farm route'])
  type(one<HTMLInputElement>('input[type="search"]'), '')

  click(all<HTMLButtonElement>('.library-learn')[0])
  expect(alice.runtime.libraryLocal.learned()).toHaveLength(1)
  expect(all('.library-learn')[0].getAttribute('aria-pressed')).toBe('true')
})

it('shows the real reviews on the board and over the work in focus', async () => {
  const { alice, projectId } = world
  const id = await alice.runtime.library.createThread({ kind: 'guide', title: 'Farm route', text: 'x', projectId })
  show(alice.runtime)
  const tickers = () => all('.library-tile .review-ticker')
  expect(tickers()).toHaveLength(0)
  act(() => all('.library-tile')[3].focus())
  await until(() => expect(tickers().map(ticker => ticker.dataset.active)).toEqual(['true']))
  click(named(t.review))
  expect(one('.library-review-text').textContent).toBe('Lovely stars')
  act(() => { location.hash = `#/library/t/${id}` })
  await until(() => expect(one('.library-work-body').textContent).toContain('Lovely stars'))
  expect(named(t.seeReviews).getAttribute('href')).toBe(`#/p/${projectId}`)
})

it('shows visitors neither group boards nor their threads', async () => {
  await world.alice.runtime.library.createThread({ kind: 'chat', title: 'Members only', text: 'x', groupId: GROUP_ID })
  show(world.outsider.runtime)
  expect(host.textContent).not.toContain('Members only')
  expect(host.textContent).not.toContain('Moon')
  expect(one('.library-compose').getAttribute('href')).toBe('#/new')
})

it('starts a thread limited to approved members, keeps the draft and opens the new thread', async () => {
  const { alice } = world
  show(alice.runtime)
  const opener = one<HTMLButtonElement>('.library-compose')
  click(opener)
  const dialog = () => one<HTMLDialogElement>('.library-composer')
  const scope = () => named(t.composer.scope, dialog())
  expect(dialog().open).toBe(true)
  expect(scope().textContent).toBe(t.composer.members)
  type(one<HTMLInputElement>('.library-composer-title'), 'First plan')

  // Escape belongs to the open menu first.
  key(scope(), 'ArrowDown')
  expect(scope().getAttribute('aria-expanded')).toBe('true')
  key(scope(), 'ArrowDown')
  expect(document.getElementById(scope().getAttribute('aria-activedescendant')!)?.textContent).toBe('Moon only')
  key(scope(), 'Escape')
  expect(scope().getAttribute('aria-expanded')).toBe('false')
  expect(scope().textContent).toBe(t.composer.members)

  act(() => { dialog().dispatchEvent(new Event('cancel', { cancelable: true })) })
  await until(() => expect(host.querySelector('.library-composer')).toBeNull())
  expect(document.activeElement).toBe(opener)
  click(opener)
  expect(one<HTMLInputElement>('.library-composer-title').value).toBe('First plan')

  type(one<HTMLTextAreaElement>('.library-editor textarea'), 'Body')
  const create = vi.spyOn(alice.runtime.library, 'createThread').mockRejectedValueOnce(new Error('offline'))
  click(named(t.composer.post, dialog()))
  await until(() => expect(dialog().querySelector('[role="alert"]')).not.toBeNull())
  expect(one<HTMLTextAreaElement>('.library-editor textarea').value).toBe('Body')
  click(named(t.composer.post, dialog()))
  await until(() => expect(location.hash).toMatch(/^#\/library\/t\//))
  expect(create).toHaveBeenLastCalledWith({ kind: 'guide', title: 'First plan', text: 'Body', groupId: MEMBERS_SCOPE })
  expect(alice.runtime.libraryLocal.getDraft()).toBeUndefined()
  await until(() => expect(one('h1').textContent).toBe('First plan'))
})

it('offers the group whose shelf is open, and shows members-only threads to members alone', async () => {
  const { alice, bob, outsider } = world
  await bob.runtime.library.createThread({ kind: 'chat', title: 'Inside', text: 'x', groupId: MEMBERS_SCOPE })
  await bob.runtime.library.createThread({ kind: 'chat', title: 'Open', text: 'x' })
  show(alice.runtime)
  await until(() => expect(rows().sort()).toEqual(['Inside', 'Open']))
  const tile = (name: string) => all<HTMLButtonElement>('.library-tile').find(element => element.querySelector('bdi')?.textContent === name)
  click(tile(messages.en.visibility.members)!)
  expect(rows()).toEqual(['Inside'])
  expect(one('.library-row .library-meta').textContent).toContain(messages.en.visibility.members)
  click(tile('Moon')!)
  click(one('.library-compose'))
  expect(named(t.composer.scope, one('.library-composer')).textContent).toBe('Moon only')

  resetBoard()
  show(outsider.runtime)
  expect(rows()).toEqual(['Open'])
  expect(tile(messages.en.visibility.members)).toBeUndefined()
})

it('defaults to approved members for someone in no group, and asks again when a draft\'s group is gone', async () => {
  const { alice } = world
  vi.spyOn(alice.runtime, 'getCatalog').mockReturnValue({ ...alice.runtime.getCatalog(), groups: new Map() })
  show(alice.runtime)
  click(one('.library-compose'))
  expect(named(t.composer.scope, one('.library-composer')).textContent).toBe(t.composer.members)
  act(() => render(null, host))
  alice.runtime.libraryLocal.saveDraft({ kind: 'guide', title: 'Old', text: 'Body', groupId: GROUP_ID })
  show(alice.runtime)
  click(one('.library-compose'))
  expect(named(t.composer.post, one('.library-composer')).disabled).toBe(true)
})

it('formats the selected text', () => {
  expect(formatText('one two', 4, 7, 'b')).toEqual({ text: 'one **two**', start: 6, end: 9 })
  expect(formatText('a\nb', 0, 3, 'list').text).toBe('- a\n- b')
  expect(formatText('a\nb', 3, 3, 'h').text).toBe('a\n## b')
  const link = formatText('see here', 4, 8, 'link')
  expect(link.text).toBe('see [here](https://)')
  expect(link.text.slice(link.start, link.end)).toBe('https://')
})

it('reads and answers a thread', async () => {
  const { alice, bob, projectId } = world
  const id = await alice.runtime.library.createThread({ kind: 'guide', title: 'Route', projectId,
    text: 'Go **north**\n![map](https://example.com/map.png)\n![no](javascript:alert(1))' })
  await bob.runtime.library.reply(id, { text: 'thanks >>1' })
  show(alice.runtime, `#/library/t/${id}`)
  expect(one('.library-text strong').textContent).toBe('north')
  expect(all<HTMLImageElement>('.library-text img').map(image => image.src)).toEqual(['https://example.com/map.png'])

  const hash = location.hash
  click(one('.library-ref'))
  expect(document.activeElement).toBe(one('.library-first'))
  expect(location.hash).toBe(hash)

  const field = one<HTMLTextAreaElement>('.library-reply-form textarea')
  click(named(t.replyTo(2)))
  expect(field.value).toBe('>>2 ')
  type(field, '>>2 done')
  const reply = vi.spyOn(alice.runtime.library, 'reply').mockRejectedValueOnce(new Error('offline'))
  click(named(t.send))
  await until(() => expect(host.querySelector('[role="alert"]')).not.toBeNull())
  expect(field.value).toBe('>>2 done')
  reply.mockRestore()
  click(named(t.send))
  await until(() => expect(all('.library-reply-list > li')).toHaveLength(2))
  expect(field.value).toBe('')

  click(named(`${t.vote} 0`))
  await until(() => expect(named(`${t.vote} 1`).getAttribute('aria-pressed')).toBe('true'))
  // A deleted reply keeps its number.
  await act(() => bob.runtime.library.remove('reply', alice.runtime.library.view().threads[0].replies[0].id))
  expect(all('.library-reply-list .library-number').map(number => number.textContent)).toEqual(['2', '3'])
  expect(one('.library-reply-list > li').textContent).toContain(t.deleted)
})

it('says so when a thread cannot be read, and lets visitors ask for access', async () => {
  const { alice, outsider } = world
  const secret = await alice.runtime.library.createThread({ kind: 'chat', title: 'Members only', text: 'x', groupId: GROUP_ID })
  show(outsider.runtime, `#/library/t/${secret}`)
  expect(host.textContent).toContain(t.missing)
  stop?.()
  act(() => render(null, host))
  const open = await alice.runtime.library.createThread({ kind: 'chat', title: 'Hello', text: 'x' })
  show(outsider.runtime, `#/library/t/${open}`)
  expect(host.querySelector('.library-reply-form')).toBeNull()
  expect(named(t.needsApproval).getAttribute('href')).toBe('#/new')
})

it('shows only Skills and Agent in the Make tabs', () => {
  show(world.alice.runtime, '#/library/skills')
  expect(all('.library-tabs a').map(tab => tab.textContent)).toEqual(['Skills', 'Agent'])
})

it('adds, filters and hands out skills', async () => {
  const { alice, bob } = world
  await bob.runtime.library.addSkill(await skillZip('open-skill'), {})
  show(alice.runtime, '#/library/skills')
  const opener = named(make.add)
  click(opener)
  const panel = one('.library-add-panel')
  const radios = () => [...panel.querySelectorAll<HTMLInputElement>('[type="radio"]')]
  expect(radios().map(radio => radio.checked)).toEqual([true, false, false])
  const file = one<HTMLInputElement>('input[type="file"]')
  Object.defineProperty(file, 'files', { value: [new File([(await skillZip('team-skill')).slice()], 'team.zip')] })
  act(() => { file.dispatchEvent(new Event('change', { bubbles: true })) })
  const submit = () => panel.querySelector<HTMLButtonElement>('[type="submit"]')!
  expect(submit().disabled).toBe(false)
  // Everyone would see it, so the writer has to look at what is inside first.
  click(radios()[2])
  expect(submit().disabled).toBe(true)
  click(one('.library-private input'))
  expect(submit().disabled).toBe(false)
  click(radios()[0])
  click(submit())
  await until(() => expect(host.querySelector('.library-add-panel')).toBeNull())
  expect(document.activeElement).toBe(opener)
  expect(alice.runtime.library.view().skills.find(skill => skill.name === 'team-skill')?.groupId).toBe(MEMBERS_SCOPE)

  const names = () => all('.library-skill h2').map(name => name.textContent)
  expect(names()).toHaveLength(2)
  click(named(make.open))
  expect(names()).toEqual(['open-skill'])

  const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
  click(named(make.commandLabel('open-skill')))
  await until(() => expect(one('.library-command').textContent).toBe(make.copied))
  expect(writeText).toHaveBeenCalledWith('mkdir -p .claude/skills && unzip -o open-skill-1.0.0.zip -d .claude/skills')

  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:dummy')
  let saved = ''
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved = this.download })
  click(named(make.zipLabel('open-skill')))
  await until(() => expect(one('.library-downloads').textContent).toContain('1'))
  expect(saved).toBe('open-skill-1.0.0.zip')
})

it('never offers a skill to more people than its source thread', async () => {
  const { alice } = world
  await alice.runtime.library.createThread({ kind: 'guide', title: 'Inside', text: 'x', groupId: MEMBERS_SCOPE })
  await alice.runtime.library.createThread({ kind: 'guide', title: 'Team', text: 'x', groupId: GROUP_ID })
  show(alice.runtime, '#/library/skills')
  click(named(make.add))
  const radios = () => all<HTMLInputElement>('.library-add-panel [type="radio"]').map(radio => [radio.checked, radio.disabled])
  const pick = (title: string) => {
    click(named(make.article, one('.library-add-panel')))
    click(all('[role="option"]').find(option => option.textContent === title)!)
  }
  click(all('.library-add-panel [type="radio"]')[2])
  pick('Inside')
  expect(radios()).toEqual([[true, false], [false, false], [false, true]])
  pick('Team')
  expect(radios()).toEqual([[false, true], [true, false], [false, true]])
})

it('closes the add panel with Escape', () => {
  show(world.alice.runtime, '#/library/skills')
  click(named(make.add))
  key(document.body, 'Escape')
  expect(host.querySelector('.library-add-panel')).toBeNull()
  expect(document.activeElement).toBe(named(make.add))
})

function queueRequests(groupId?: string) {
  localStorage.setItem('gdm-world:library-agent:v1', JSON.stringify({ queue: ['Plan A', 'Plan B'].map(title =>
    ({ type: 'thread', id: crypto.randomUUID(), at: Date.now(), title, text: 'Draft', kind: 'guide', ...(groupId && { groupId }) })) }))
  window.dispatchEvent(new StorageEvent('storage', { key: null }))
}

it('leaves an agent\'s posts to the user', async () => {
  const { alice } = world
  show(alice.runtime, '#/library/agent')
  act(() => queueRequests(GROUP_ID))
  const cards = () => all('.library-request-card')
  expect(cards()).toHaveLength(2)
  expect(cards()[0].textContent).toContain('Moon')
  click(named(make.reject, cards()[1]))
  expect(cards()).toHaveLength(1)

  click(named(make.edit, cards()[0]))
  type(one<HTMLTextAreaElement>('.library-request-card textarea'), 'Checked')
  click(named(make.save, cards()[0]))
  expect(alice.runtime.library.view().threads).toHaveLength(0)
  click(named(make.approve, cards()[0]))
  await until(() => expect(cards()).toHaveLength(0))
  await until(() => expect(alice.runtime.library.view().threads).toMatchObject([{ title: 'Plan A', text: 'Checked', agent: true, groupId: GROUP_ID }]))
  expect(one('.library-log').textContent).toContain('Plan A')
})

it('starts with group reading and unchecked posting off, and pairs a node', async () => {
  const { alice } = world
  show(alice.runtime, '#/library/agent')
  const switches = () => all<HTMLInputElement>('.library-permissions [role="switch"]')
  expect(switches().map(input => input.checked)).toEqual([true, true, false, true, true, false])
  click(switches()[2])
  expect(alice.runtime.libraryAgent.permissions().group).toBe(true)

  const state = () => one('.library-node-state')
  expect(state().dataset.connected).toBe('false')
  click(one('.library-node [role="switch"]'))
  type(one<HTMLInputElement>('.library-node form input'), 'dummy-code')
  click(named(messages.en.mcp.pair))
  await until(() => expect(state().textContent).toBe(make.connected))
  expect(alice.pair).toHaveBeenCalledWith('dummy-code')
})

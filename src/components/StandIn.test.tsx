import { render } from 'preact'
import { act } from 'preact/test-utils'
import { expect, it, vi } from 'vitest'
import { LanguageContext } from '../i18n'
import { deriveCatalog } from '../lib/catalogStore'
import type { Runtime } from '../lib/runtime'
import { defaultStandIn } from '../lib/standin/standin'
import { makeWire } from '../lib/wires'
import { approve, identities } from '../test/fixtures'
import { StandInBadge, StandInChat, StandInSettings } from './StandIn'

it('shows the AI badge to an unregistered visitor only while the approved owner is enabled and offline', async () => {
  const [root, owner, visitor] = await identities()
  const now = Date.now()
  const grant = await approve(root, owner, 'member', now - 1000)
  const record = await makeWire(owner, { type: 'gdmw:standin', ...defaultStandIn(), enabled: true, updatedAt: now,
    pack: ['Hello from the stand-in!'] })
  const disabled = await makeWire(owner, { type: 'gdmw:standin', ...defaultStandIn(), updatedAt: now + 1 })
  let catalog = deriveCatalog([grant, record], [root.did], now)
  let online = false
  const runtime = {
    getCatalog: () => catalog, getSelf: () => ({ id: visitor.did }),
    getPresence: () => online ? { activity: 'online' } : undefined,
    subscribe: () => () => {},
  } as unknown as Runtime
  const host = document.body.appendChild(document.createElement('div'))
  const show = () => act(() => render(<LanguageContext.Provider value="en">
    <StandInBadge runtime={runtime} did={owner.did} name="Mika" />
  </LanguageContext.Provider>, host))
  try {
    show()
    const button = host.querySelector<HTMLButtonElement>('.standin-badge')!
    expect(button.getAttribute('aria-label')).toBe('Talk to Mika’s AI stand-in')
    expect(host.textContent).not.toContain(owner.did)
    act(() => button.click())
    expect(host.querySelector('dialog')?.textContent).toContain('AI stand-in')
    expect(host.querySelector('.standin-leave-note')).toBeNull()
    const input = host.querySelector<HTMLInputElement>('.standin-compose input')!
    act(() => { input.value = 'Hi!'; input.dispatchEvent(new Event('input', { bubbles: true })) })
    await act(async () => { host.querySelector<HTMLButtonElement>('.standin-compose button')!.click() })
    expect(host.querySelector('.standin-bubble:last-child')?.textContent).toContain('Hello from the stand-in!')
    expect(host.querySelector<HTMLButtonElement>('.standin-leave-note')?.disabled).toBe(true)
    online = true; show()
    expect(host.querySelector('.standin-badge')).toBeNull()
    expect(host.querySelector('dialog')).toBeNull()
    online = false; show()
    expect(host.querySelector('.standin-badge')).not.toBeNull()
    expect(host.querySelector('dialog')).toBeNull()
    catalog = deriveCatalog([grant, record, disabled], [root.did], now)
    show(); expect(host.querySelector('.standin-badge')).toBeNull()
    catalog = deriveCatalog([record], [root.did], now)
    show(); expect(host.querySelector('.standin-badge')).toBeNull()
  } finally { act(() => render(null, host)); host.remove() }
})

it('offers an approved visitor an editable note only after an exchange and publishes only on confirmation', async () => {
  const [root, owner, visitor] = await identities()
  const now = Date.now()
  const record = await makeWire(owner, { type: 'gdmw:standin', ...defaultStandIn(), enabled: true, updatedAt: now, pack: ['Hello!'] })
  const catalog = deriveCatalog([record, await approve(root, owner, 'member', 1), await approve(root, visitor, 'member', 1)], [root.did], now)
  const leaveStandinNote = vi.fn(async () => {})
  const runtime = { getSelf: () => ({ id: visitor.did }), getCatalog: () => catalog, getPresence: () => undefined,
    canLeaveStandinNote: () => true, leaveStandinNote } as unknown as Runtime
  const host = document.body.appendChild(document.createElement('div'))
  try {
    act(() => render(<LanguageContext.Provider value="en"><StandInChat runtime={runtime} did={owner.did} name="Mika" record={record} onClose={() => {}} /></LanguageContext.Provider>, host))
    expect(host.querySelector('.standin-leave-note')).toBeNull()
    const input = host.querySelector<HTMLInputElement>('.standin-compose input')!
    act(() => { input.value = 'Hi!'; input.dispatchEvent(new Event('input', { bubbles: true })) })
    await act(async () => { host.querySelector<HTMLButtonElement>('.standin-compose button')!.click() })
    const button = host.querySelector<HTMLButtonElement>('.standin-leave-note')!
    expect(button.disabled).toBe(false)
    await act(async () => { button.click() })
    const draft = host.querySelector<HTMLTextAreaElement>('.standin-note-form textarea')!
    expect(draft.value).toBe('')
    const submit = host.querySelector<HTMLButtonElement>('.standin-note-form button[type="submit"]')!
    expect(submit.disabled).toBe(true)
    act(() => { draft.value = 'We talked about the garden.'; draft.dispatchEvent(new Event('input', { bubbles: true })) })
    expect(leaveStandinNote).not.toHaveBeenCalled()
    expect(submit.disabled).toBe(false)
    await act(async () => { submit.click() })
    expect(leaveStandinNote).toHaveBeenCalledExactlyOnceWith(owner.did, 'We talked about the garden.', undefined)
    expect(host.querySelector('.standin-note-actions')?.textContent).toContain('Note left')
  } finally { act(() => render(null, host)); host.remove() }
})

it('starts owner settings OFF with no sources and saves only explicitly selected options', async () => {
  const [owner] = await identities()
  const catalog = deriveCatalog([], [owner.did], Date.now())
  const setStandin = vi.fn(async () => {})
  const onClose = vi.fn()
  const runtime = { getCatalog: () => catalog, getSelf: () => ({ id: owner.did }), setStandin } as unknown as Runtime
  const host = document.body.appendChild(document.createElement('div'))
  try {
    act(() => render(<LanguageContext.Provider value="en"><StandInSettings runtime={runtime} did={owner.did} onClose={onClose} /></LanguageContext.Provider>, host))
    const inputs = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    expect(inputs.map(input => input.checked)).toEqual([false, false, false])
    act(() => { inputs[0].click(); inputs[1].click() })
    const persona = host.querySelector<HTMLTextAreaElement>('textarea')!
    act(() => { persona.value = 'Friendly'; persona.dispatchEvent(new Event('input', { bubbles: true })) })
    await act(async () => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    expect(setStandin).toHaveBeenCalledWith({ enabled: true, sources: { works: true, profile: false }, persona: 'Friendly' })
    expect(onClose).toHaveBeenCalledOnce()
  } finally { act(() => render(null, host)); host.remove() }
})

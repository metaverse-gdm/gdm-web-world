import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanguageContext } from '../i18n'
import { InfoHint } from './InfoHint'

let host: HTMLDivElement

beforeEach(() => { host = document.body.appendChild(document.createElement('div')) })
afterEach(() => {
  act(() => render(null, host))
  host.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function setup() {
  const onClick = vi.fn()
  act(() => render(<LanguageContext.Provider value="en"><div onClick={onClick}>
    <label>URL<input /><InfoHint>Details <a href="#help">Help</a></InfoHint></label>
    <button type="button" class="outside">Outside</button>
  </div></LanguageContext.Provider>, host))
  const trigger = host.querySelector<HTMLButtonElement>('.info-hint-trigger')!
  const popup = document.getElementById(trigger.getAttribute('aria-controls')!)!
  const wrapper = trigger.parentElement!
  const link = popup.querySelector('a')!
  const outside = host.querySelector<HTMLButtonElement>('.outside')!
  return { trigger, popup, wrapper, link, outside, onClick }
}

it('opens on mouse hover and keyboard focus, keeping the link available until focus leaves', () => {
  const { trigger, popup, wrapper, link, outside } = setup()
  expect(trigger.getAttribute('aria-label')).toBe('More info')
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(popup.hasAttribute('inert')).toBe(true)

  act(() => { wrapper.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' })) })
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  expect(trigger.getAttribute('aria-describedby')).toBe(popup.id)
  expect(link.getAttribute('href')).toBe('#help')
  expect(popup.hasAttribute('inert')).toBe(false)
  act(() => { wrapper.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' })) })
  expect(trigger.getAttribute('aria-expanded')).toBe('false')

  act(() => trigger.focus())
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  act(() => link.focus())
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  act(() => outside.focus())
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
})

it('toggles on tap, dismisses on Escape or outside click, and does not activate the label or parent', () => {
  const { trigger, popup, wrapper, link, outside, onClick } = setup()
  act(() => { wrapper.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'touch' })) })
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  act(() => trigger.click())
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  expect(document.activeElement).toBe(trigger)
  expect(onClick).not.toHaveBeenCalled()
  act(() => trigger.click())
  expect(trigger.getAttribute('aria-expanded')).toBe('false')

  act(() => trigger.click())
  act(() => link.focus())
  act(() => { link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  expect(popup.hasAttribute('inert')).toBe(true)
  expect(document.activeElement).toBe(trigger)

  act(() => trigger.click())
  const click = new MouseEvent('click', { bubbles: true, cancelable: true })
  act(() => { link.dispatchEvent(click) })
  expect(click.defaultPrevented).toBe(false)
  expect(onClick).not.toHaveBeenCalled()
  act(() => outside.click())
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
})

it('clamps a right-edge hint inside a 360px viewport and flips above when needed', () => {
  const { trigger, popup, wrapper } = setup()
  vi.stubGlobal('visualViewport', Object.assign(new EventTarget(), {
    offsetLeft: 0, offsetTop: 0, width: 360, height: 640,
  }))
  vi.spyOn(wrapper, 'getBoundingClientRect').mockReturnValue(new DOMRect(310, 540, 44, 44))
  vi.spyOn(popup, 'offsetWidth', 'get').mockReturnValue(280)
  vi.spyOn(popup, 'scrollHeight', 'get').mockReturnValue(200)
  act(() => trigger.click())
  expect(popup.style.width).toBe('280px')
  expect(310 + parseFloat(popup.style.left)).toBe(68)
  expect(popup.dataset.placement).toBe('above')
})

import { readFileSync } from 'node:fs'
import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EmojiPicker } from './EmojiPicker'

const viewport = Object.assign(new EventTarget(), { offsetLeft: 0, offsetTop: 0, width: 320, height: 568 })
const onClose = vi.fn()
let host: HTMLDivElement
let anchor: HTMLButtonElement
const picker = () => document.querySelector<HTMLElement>('.emoji-picker')!

beforeEach(() => {
  vi.stubGlobal('visualViewport', Object.assign(viewport, { offsetTop: 0, height: 568 }))
  onClose.mockClear()
  host = document.body.appendChild(document.createElement('div'))
  anchor = document.body.appendChild(document.createElement('button'))
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(500)
})
afterEach(() => {
  act(() => render(null, host))
  host.remove()
  anchor.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function open(top: number) {
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, top, 44, 44))
  act(() => render(<EmojiPicker id="picker" anchor={anchor} recent={[]} onChoose={() => {}} onClose={onClose} />, host))
}
/** The software keyboard shrinks the visible area and pans it. */
function showKeyboard(offsetTop: number) {
  act(() => {
    Object.assign(viewport, { offsetTop, height: 278 })
    viewport.dispatchEvent(new Event('resize'))
  })
}

it.each([[100, 290], [280, 19], [480, 200]])('keeps the custom emoji field on screen when the keyboard opens (button at %i, view from %i)', (top, offsetTop) => {
  open(top)
  picker().querySelector('input')!.focus()
  showKeyboard(offsetTop)
  expect(onClose).not.toHaveBeenCalled()
  const start = parseFloat(picker().style.top)
  expect(picker().dataset.placement).toBe('below')
  expect(start).toBeGreaterThanOrEqual(offsetTop + 8)
  expect(start + parseFloat(picker().style.maxHeight)).toBeLessThanOrEqual(offsetTop + 278 - 8)
  // The field is the last thing in the panel.
  expect(picker().scrollTop).toBe(500)
})

it('still closes when the button leaves the screen while nothing is being typed', () => {
  open(100)
  showKeyboard(290)
  expect(onClose).toHaveBeenCalledWith(false)
})

it('lets a long author name shrink instead of widening the notice for viewers without approval', () => {
  const css = readFileSync('src/styles/app.css', 'utf8')
  expect(css).toMatch(/\.feedback-notice \{[^}]*grid-template-columns: minmax\(0, 1fr\)/)
})

import { render } from 'preact'
import { act } from 'preact/test-utils'
import { useContext } from 'preact/hooks'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanguageContext } from '../i18n'
import type { NetworkView } from '../lib/network'
import { ConnectionNotice, CONNECTION_GRACE_MS } from './ConnectionNotice'
import { ToastContext, ToastProvider } from './Toast'

let host: HTMLDivElement
let online: boolean
const retry = vi.fn()
const toast = () => host.querySelector('.connection-toast')
const message = () => toast()?.querySelector('span')?.textContent
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
function OrdinaryToast() {
  const showToast = useContext(ToastContext)
  return <button type="button" onClick={() => showToast({ message: 'Copied', kind: 'status' })}>Copy</button>
}
function show(status?: NetworkView['status'], failed = false, retryExhausted = false) {
  act(() => render(<LanguageContext.Provider value="en">
    <ToastProvider connectionNotice={<ConnectionNotice status={status} failed={failed} retryExhausted={retryExhausted} retry={retry} />}>
      <main><OrdinaryToast /></main>
    </ToastProvider>
  </LanguageContext.Provider>, host))
}

it('offers manual recovery once automatic attempts are exhausted', () => {
  show('offline', false, true)
  expect(message()).toBe('Offline')
  const button = toast()?.querySelector('button')
  expect(button?.textContent).toBe('Retry')
  button?.click()
  expect(retry).toHaveBeenCalledOnce()
})
function setOnline(value: boolean) {
  online = value
  act(() => { window.dispatchEvent(new Event(value ? 'online' : 'offline')) })
}

beforeEach(() => {
  vi.useFakeTimers()
  online = true
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online)
  retry.mockClear()
  host = document.body.appendChild(document.createElement('div'))
})
afterEach(() => {
  act(() => render(null, host))
  host.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('ignores initial joining and brief disconnects without announcing recovery', () => {
  show()
  advance(CONNECTION_GRACE_MS * 2)
  show('joining')
  advance(CONNECTION_GRACE_MS * 2)
  expect(toast()).toBeNull()
  show('joined')
  show('offline')
  advance(5000)
  show('joining')
  advance(2000)
  show('joined')
  advance(CONNECTION_GRACE_MS)
  expect(toast()).toBeNull()
})

it('notifies after the grace period across retries, then briefly announces recovery', () => {
  show('joined')
  show('offline')
  advance(5000)
  show('joining')
  advance(CONNECTION_GRACE_MS - 5001)
  expect(toast()).toBeNull()
  advance(1)
  expect(message()).toBe('Disconnected · Reconnecting…')
  expect(toast()?.parentElement?.getAttribute('aria-live')).toBe('polite')
  expect(toast()?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  show('joined')
  expect(message()).toBe('Reconnected')
  advance(2999)
  expect(message()).toBe('Reconnected')
  advance(1)
  expect(toast()).toBeNull()
})

it('keeps a single notice during repeated failures and starts a new grace period after recovery', () => {
  show('joining')
  show('offline')
  advance(CONNECTION_GRACE_MS)
  const firstNotice = toast()
  expect(firstNotice).not.toBeNull()
  for (let i = 0; i < 3; i++) {
    show('joining')
    show('offline')
    advance(CONNECTION_GRACE_MS)
    expect(toast()).toBe(firstNotice)
    expect(host.querySelectorAll('.connection-toast')).toHaveLength(1)
  }
  show('joined')
  expect(message()).toBe('Reconnected')
  show('offline')
  expect(toast()).toBeNull()
  advance(CONNECTION_GRACE_MS)
  expect(message()).toBe('Disconnected · Reconnecting…')
})

it('prioritizes the browser offline state and waits for the room to join after going online', () => {
  show('joined')
  setOnline(false)
  advance(CONNECTION_GRACE_MS - 1)
  expect(toast()).toBeNull()
  advance(1)
  expect(message()).toBe('Offline')
  show('offline')
  setOnline(true)
  expect(message()).toBe('Disconnected · Reconnecting…')
  show('joining')
  expect(message()).toBe('Disconnected · Reconnecting…')
  show('joined')
  expect(message()).toBe('Reconnected')
})

it('detects an initially offline browser before the runtime is ready', () => {
  online = false
  show()
  advance(CONNECTION_GRACE_MS)
  expect(message()).toBe('Offline')
  setOnline(true)
  expect(message()).toBe('Disconnected · Reconnecting…')
  show('joined')
  expect(message()).toBe('Reconnected')
})

it('keeps a terminal startup failure visible and offers retry', () => {
  show(undefined, true)
  advance(CONNECTION_GRACE_MS * 10)
  expect(message()).toBe('Could not start')
  const button = toast()!.querySelector('button')!
  expect(button.textContent).toBe('Retry')
  act(() => button.click())
  expect(retry).toHaveBeenCalledExactlyOnceWith()
})

it('does not replace an ongoing connection notice with an ordinary toast', () => {
  show('offline')
  advance(CONNECTION_GRACE_MS)
  const ongoing = toast()
  act(() => host.querySelector<HTMLButtonElement>('main button')!.click())
  expect(host.querySelectorAll('.toast')).toHaveLength(2)
  expect(toast()).toBe(ongoing)
  advance(3000)
  expect(host.querySelectorAll('.toast')).toHaveLength(1)
  expect(toast()).toBe(ongoing)
})

import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { LanguageContext, messages } from '../i18n'
import { deriveCatalog } from '../lib/catalogStore'
import type { Runtime } from '../lib/runtime'
import { AdminPage } from './Admin'

const host = document.createElement('div')
afterEach(() => {
  act(() => render(null, host))
  host.remove()
})

it.each(['ja', 'en', 'zh'] as const)('explains how to get join requests in %s', language => {
  const runtime = {
    getCatalog: () => deriveCatalog([], [], 0),
    getKnownLeaves: () => new Map(),
    getRequests: () => [],
  } as unknown as Runtime
  document.body.append(host)
  act(() => render(<LanguageContext.Provider value={language}><AdminPage runtime={runtime} /></LanguageContext.Provider>, host))

  const t = messages[language]
  const emptyState = host.querySelector('.empty-state')
  expect(emptyState?.querySelector('h3')?.textContent).toBe(t.noRequests)
  expect(emptyState?.querySelector('p')?.textContent).toBe(t.noRequestsHelp)
  expect(emptyState?.querySelector('p')?.textContent).toContain(t.requestAccess)
  const homeLink = emptyState?.querySelector('a[href="#/"]')
  expect(homeLink?.textContent).toBe(t.openCommunityHome)
  expect(emptyState?.closest('section')?.querySelector('ul')).toBeNull()
})

it.each(['ja', 'en', 'zh'] as const)('shows an invalid DID beside the field in %s', language => {
  const approve = vi.fn<Runtime['approve']>()
  const runtime = {
    approve,
    getCatalog: () => deriveCatalog([], [], 0),
    getKnownLeaves: () => new Map(),
    getRequests: () => [],
  } as unknown as Runtime
  document.body.append(host)
  act(() => render(<LanguageContext.Provider value={language}><AdminPage runtime={runtime} /></LanguageContext.Provider>, host))

  const input = host.querySelector<HTMLInputElement>('input[name="did"]')!
  input.value = 'invalid-did'
  act(() => { input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })

  const error = input.nextElementSibling
  expect(error?.textContent).toBe(messages[language].invalidDid)
  expect(error?.getAttribute('role')).toBe('alert')
  expect(input.getAttribute('aria-describedby')).toBe(error?.id)
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(document.activeElement).toBe(input)
  expect(approve).not.toHaveBeenCalled()
})

it('names each pending request action with its requester', () => {
  const names = ['Ada Lovelace', 'Grace Hopper']
  const runtime = {
    getCatalog: () => deriveCatalog([], [], 0),
    getKnownLeaves: () => new Map(),
    getRequests: () => names.map((name, index) => ({
      displayName: ` ${name} `,
      fromId: `did:key:requester${index}`,
      signature: `request-${index}`,
      requestedAt: 1,
    })),
  } as unknown as Runtime
  document.body.append(host)
  act(() => render(<LanguageContext.Provider value="en"><AdminPage runtime={runtime} /></LanguageContext.Provider>, host))

  const rows = Array.from(host.querySelectorAll('.admin-list > li'))
  expect(rows.map(row => Array.from(row.querySelectorAll('.actions button'), button => button.getAttribute('aria-label'))))
    .toEqual(names.map(name => [`Approve as member (${name})`, `Approve as admin (${name})`, `Reject (${name})`]))
})

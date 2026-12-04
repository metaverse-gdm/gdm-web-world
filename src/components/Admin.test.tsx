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

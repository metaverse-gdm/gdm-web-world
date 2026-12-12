import { generateVaultCode } from '@tik-choco/mistvault'
import { afterEach, expect, it } from 'vitest'
import { clearVaultLink, pendingVaultCode, receiveVaultLink } from './vaultLink'

afterEach(() => { clearVaultLink(); history.replaceState(null, '', '#/') })

it('takes a device link code out of the address on load and while the app is open', () => {
  const code = generateVaultCode()
  history.replaceState(null, '', `#tc-vault=${code}`)
  receiveVaultLink()
  expect(pendingVaultCode()).toBe(code)
  expect(location.hash).toBe('#/settings')

  clearVaultLink()
  history.replaceState(null, '', '#/works')
  window.dispatchEvent(new HashChangeEvent('hashchange'))
  expect(pendingVaultCode()).toBeUndefined()
  expect(location.hash).toBe('#/works')

  history.replaceState(null, '', `#tc-vault=${code}`)
  window.dispatchEvent(new HashChangeEvent('hashchange'))
  expect(pendingVaultCode()).toBe(code)
  expect(location.hash).toBe('#/settings')
})

import { consumeVaultLink } from '@tik-choco/mistvault'

let pending: string | undefined
export const pendingVaultCode = () => pending
export const clearVaultLink = () => { pending = undefined }

function receive() {
  if (!new URLSearchParams(location.hash.slice(1)).has('tc-vault')) return false
  // An unusable code is passed on too, so the panel can say so.
  pending = consumeVaultLink() ?? ''
  history.replaceState(history.state, '', '#/settings')
  return true
}

/**
 * Takes the private code out of the address before the app reads its route. Importing it still
 * needs a confirmation. Call this before the app listens for route changes.
 */
export function receiveVaultLink() {
  receive()
  window.addEventListener('hashchange', event => {
    if (!receive()) return
    event.stopImmediatePropagation()
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
}

import { MistaiError } from '@tik-choco/mistai'
import {
  loadDelegation, parseDelegation, requestDelegation, saveDelegation, subscribeDelegation, verifyDelegation,
  type DelegationV1,
} from '@tik-choco/mistai/identity'
import { APP_ID } from '../config'
import { messages, type Language } from '../i18n'
import { CLOCK_SKEW_MS, DAY_MS, verifyDelegationSync } from './delegation'
import { createMistNode } from './mistClient'

function persist(delegation: DelegationV1, isCurrent: () => boolean) {
  if (!isCurrent()) throw new MistaiError('PAIRING_INVALID_DELEGATION', 'The browser identity changed during pairing')
  saveDelegation(delegation)
  if (loadDelegation()?.sig !== delegation.sig) throw new DOMException('Delegation storage unavailable', 'StorageError')
}

export async function pairDidDelegation(code: string, leaf: string, isCurrent: () => boolean) {
  const delegation = await requestDelegation({ code, leaf, app: APP_ID, createNode: createMistNode })
  persist(delegation, isCurrent)
}

export async function importDidDelegation(json: string, leaf: string, isCurrent: () => boolean = () => true) {
  const delegation = parseDelegation(json)
  if (!delegation || !await verifyDelegation(delegation, { leaf })) {
    throw new MistaiError('PAIRING_INVALID_DELEGATION', 'Invalid delegation')
  }
  persist(delegation, isCurrent)
}

export function classifyPairingError(error: unknown) {
  if (error instanceof DOMException && error.name === 'StorageError') return 'storageError'
  if (!(error instanceof MistaiError)) return 'unknownError'

  switch (error.code) {
    case 'INVALID_PAIRING_CODE': return 'invalidCode'
    case 'JOIN_FAILED': return 'connectionError'
    // No reply can also mean a valid-looking typo or a session that has already ended.
    case 'PAIRING_TIMEOUT': return 'timeoutError'
    case 'PAIRING_INVALID_DELEGATION': return 'invalidDelegation'
    case 'PAIRING_REJECTED':
      if (error.details?.code === 'expired') return 'expiredCode'
      if (error.details?.code === 'rejected') return 'rejectedCode'
      return 'unknownError'
    default: return 'unknownError'
  }
}

export function formatPairingError(error: unknown, locale: Language): string {
  const category = classifyPairingError(error)
  const message = messages[locale].pairing[category]
  if (category !== 'unknownError') return message

  // Exception messages can include input or remote text. Show only known diagnostic labels.
  if (error instanceof MistaiError && error.code === 'PAIRING_REJECTED') return message + '\nPAIRING_REJECTED'
  if (error instanceof TypeError) return message + '\nTypeError'
  if (error instanceof DOMException) return message + '\nDOMException'
  return message
}

export function createLocalPerson(leaf: string, changed: () => void) {
  let delegation: DelegationV1 | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  function update() {
    clearTimeout(timer)
    const now = Date.now()
    const stored = loadDelegation()
    delegation = verifyDelegationSync(stored, leaf, now) ? stored : undefined
    if (delegation) {
      const expiry = Date.parse(delegation.exp)
      const next = now < expiry - 7 * DAY_MS ? expiry - 7 * DAY_MS : expiry + CLOCK_SKEW_MS + 1
      timer = setTimeout(refresh, Math.min(next - now, 2_147_483_647))
    }
  }
  function refresh() {
    update()
    changed()
  }
  update()
  const unsubscribe = subscribeDelegation(refresh)
  // Refresh after a background tab resumes, including after a clock change.
  window.addEventListener('focus', refresh)
  return {
    get() {
      const now = Date.now()
      const active = delegation && now >= Date.parse(delegation.iat) - CLOCK_SKEW_MS
        && now <= Date.parse(delegation.exp) + CLOCK_SKEW_MS ? delegation : undefined
      return { id: active?.root ?? leaf, delegation: active, expiresSoon: !!active && Date.parse(active.exp) - now <= 7 * DAY_MS }
    },
    setLeaf(next: string) { leaf = next; refresh() },
    refresh,
    dispose() {
      clearTimeout(timer)
      unsubscribe()
      window.removeEventListener('focus', refresh)
    },
  }
}

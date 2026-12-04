import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { MistaiError } from '@tik-choco/mistai'
import { loadDelegation, requestDelegation, saveDelegation, SHARED_DELEGATION_KEY, signDelegation } from '@tik-choco/mistai/identity'
import { classifyPairingError, createLocalPerson, formatPairingError, importDidDelegation } from '../lib/didPairing'
import { CLOCK_SKEW_MS, DAY_MS } from '../lib/delegation'
import { MISTL_RELEASES_URL } from '../lib/mistlSite'
import { LanguageContext, messages } from '../i18n'
import { identities } from '../test/fixtures'
import { MistlPairing } from './MistlPairing'

vi.mock('@tik-choco/mistlib-web', () => ({
  MistNode: vi.fn(),
  DELIVERY_RELIABLE: 0, EVENT_RAW: 0, EVENT_PEER_CONNECTED: 2, EVENT_PEER_DISCONNECTED: 3,
  EVENT_ALL_CONNECTIONS_LOST: 9, EVENT_ROOM_JOINED: 10, EVENT_ROOM_JOIN_FAILED: 11, EVENT_ROOM_LEFT: 12,
  storage_add: vi.fn(), storage_get: vi.fn(), storage_add_pinned: vi.fn(),
  storage_kv_get: vi.fn(), storage_kv_set: vi.fn(),
}))
vi.mock('@tik-choco/mistai/identity', async importOriginal => ({
  ...await importOriginal<typeof import('@tik-choco/mistai/identity')>(),
  requestDelegation: vi.fn(),
}))

beforeEach(() => { localStorage.clear(); document.documentElement.lang = 'ja'; vi.resetAllMocks() })
afterEach(() => { vi.useRealTimers(); localStorage.clear() })

it.each([
  [new MistaiError('INVALID_PAIRING_CODE', ''), 'invalidCode'],
  [new MistaiError('JOIN_FAILED', ''), 'connectionError'],
  [new MistaiError('PAIRING_TIMEOUT', ''), 'timeoutError'],
  [new MistaiError('PAIRING_INVALID_DELEGATION', ''), 'invalidDelegation'],
  [new MistaiError('PAIRING_REJECTED', '', { code: 'expired' }), 'expiredCode'],
  [new MistaiError('PAIRING_REJECTED', '', { code: 'rejected' }), 'rejectedCode'],
  [new DOMException('', 'StorageError'), 'storageError'],
  [new MistaiError('PAIRING_REJECTED', 'expired'), 'unknownError'],
  [new MistaiError('PAIRING_REJECTED', '', { code: 'internal' }), 'unknownError'],
  [new MistaiError('REMOTE_ERROR', ''), 'unknownError'],
  [new Error('The pairing code is invalid.'), 'unknownError'],
  [undefined, 'unknownError'],
])('classifies %s as %s', (error, category) => {
  expect(classifyPairingError(error)).toBe(category)
})

it('shows a safe diagnostic instead of untrusted error text', () => {
  const error = new MistaiError('PAIRING_REJECTED', 'sensitive payload', { code: 'unrecognized' })
  expect(formatPairingError(error, 'en')).toBe(messages.en.pairing.unknownError + '\nPAIRING_REJECTED')
  expect(formatPairingError(new Error('sensitive payload'), 'en')).toBe(messages.en.pairing.unknownError)
})

it('formats mistai pairing and browser storage errors in Simplified Chinese', () => {
  expect(formatPairingError(new MistaiError('PAIRING_TIMEOUT', 'timeout'), 'zh')).toContain('重新运行 mistl key pair')
  expect(formatPairingError(new DOMException('Storage unavailable', 'StorageError'), 'zh'))
    .toBe('无法保存配对信息。请检查浏览器的存储设置。')
})

it.each([
  ['ja', 'mistl を入手', 'mistl を起動', 'ネットワークをオン', '表示されたコードを入力', '展開したフォルダー'],
  ['en', 'Get mistl', 'start mistl', 'Turn on networking', 'Enter the code', 'extracted folder'],
  ['zh', '获取 mistl', '启动 mistl', '启用网络', '输入显示的配对码', '解压后的文件夹'],
] as const)('shows ordered setup instructions and the official download for %s', async (language, download, start, network, code, folder) => {
  const [leaf] = await identities()
  const host = document.body.appendChild(document.createElement('div'))
  try {
    act(() => render(<LanguageContext.Provider value={language}>
      <MistlPairing runtime={{
        identity: leaf,
        getSelf: () => ({ id: leaf.did, delegation: undefined, expiresSoon: false }),
        refreshDelegation: vi.fn(),
      }} />
    </LanguageContext.Provider>, host))
    const steps = host.querySelectorAll('form ol > li')
    expect(steps).toHaveLength(3)
    const link = steps[0].querySelector('a')
    expect(link?.textContent).toBe(download)
    expect(link?.href).toBe(MISTL_RELEASES_URL)
    expect(steps[0].textContent).toContain(start)
    expect(steps[1].textContent).toContain(network)
    expect(steps[1].textContent).toContain(' mistl network on')
    expect(steps[1].textContent).toContain('PATH')
    expect(steps[1].textContent).toContain(folder)
    expect(steps[1].textContent).toContain('.\\mistl.exe network on')
    expect(steps[1].textContent).toContain('./mistl network on')
    expect(steps[2].textContent).toContain(' mistl key pair')
    expect(steps[2].textContent).toContain('PATH')
    expect(steps[2].textContent).toContain(folder)
    expect(steps[2].textContent).toContain('.\\mistl.exe key pair')
    expect(steps[2].textContent).toContain('./mistl key pair')
    expect(steps[2].textContent).toContain(code)
    expect(host.querySelector('input')?.getAttribute('aria-describedby')).toBe(steps[2].id)
    expect(host.querySelector('.pairing-status')).toBeNull()
    expect(host.querySelector('.pairing-manual textarea')).not.toBeNull()
  } finally {
    act(() => render(null, host))
    host.remove()
  }
})

it('shows pairing errors, discards a reply for a replaced identity, and saves and unlinks a valid pairing', async () => {
  const [root, leaf, replacement] = await identities()
  const delegation = await signDelegation(root, leaf.did)
  const host = document.body.appendChild(document.createElement('div'))
  const localPerson = createLocalPerson(leaf.did, () => draw())
  let identity = leaf
  const runtime = { get identity() { return identity }, getSelf: localPerson.get, refreshDelegation: localPerson.refresh }
  function draw() { render(<MistlPairing runtime={runtime} />, host) }
  const code = '0123-4567-89AB-CDEF'
  function submit() {
    host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  }
  try {
    act(draw)
    const input = host.querySelector('input')!
    act(() => {
      input.value = code
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    let rejectPairing: (error: Error) => void = () => {}
    const pending = new Promise<Awaited<ReturnType<typeof requestDelegation>>>((_, reject) => { rejectPairing = reject })
    vi.mocked(requestDelegation).mockReturnValueOnce(pending)
    act(submit)
    expect(host.textContent).toContain('連携を確認しています')
    await act(async () => { rejectPairing(new MistaiError('PAIRING_TIMEOUT', 'timeout')) })
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toBe(messages.ja.pairing.timeoutError))
    expect(loadDelegation()).toBeUndefined()

    let resolvePairing!: (value: typeof delegation) => void
    vi.mocked(requestDelegation).mockReturnValueOnce(new Promise(resolve => { resolvePairing = resolve }))
    act(submit)
    expect(requestDelegation).toHaveBeenCalledTimes(2)
    act(() => {
      identity = replacement
      localPerson.setLeaf(replacement.did)
    })
    await act(async () => { resolvePairing(delegation) })
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toBe(messages.ja.pairing.invalidDelegation))
    expect(loadDelegation()).toBeUndefined()
    identity = leaf
    act(() => localPerson.setLeaf(leaf.did))

    vi.mocked(requestDelegation).mockResolvedValueOnce(delegation)
    await act(async () => { submit() })
    await vi.waitFor(() => expect(host.querySelector('time')?.dateTime).toBe(delegation.exp))
    expect(requestDelegation).toHaveBeenLastCalledWith({
      code, leaf: leaf.did, app: 'gdm-world', createNode: expect.any(Function),
    })
    expect(loadDelegation()).toEqual(delegation)
    expect(host.querySelector('.identity')?.getAttribute('aria-label')).toContain(root.did)
    expect(host.querySelector('#mistl-unpair-warning')?.textContent).toBe(messages.ja.pairing.unlinkWarning)
    expect(host.querySelector('.pairing-steps')).toBeNull()
    expect(host.querySelector('input')).not.toBeNull()
    expect(host.querySelector('.pairing-manual textarea')).not.toBeNull()

    await act(async () => { host.querySelector<HTMLButtonElement>('button.danger')?.click() })
    expect(loadDelegation()).toBeUndefined()
    await vi.waitFor(() => expect(host.querySelector('time')).toBeNull())
    expect(host.querySelector('.pairing-steps')).not.toBeNull()
  } finally {
    act(() => render(null, host))
    host.remove()
    localPerson.dispose()
  }
})

it('verifies manually pasted JSON against this leaf before saving', async () => {
  const [root, leaf, other] = await identities()
  const delegation = await signDelegation(root, leaf.did)
  await expect(importDidDelegation(JSON.stringify(delegation), other.did)).rejects.toMatchObject({
    code: 'PAIRING_INVALID_DELEGATION',
  })
  expect(loadDelegation()).toBeUndefined()
  await importDidDelegation(JSON.stringify(delegation), leaf.did)
  expect(loadDelegation()).toEqual(delegation)
})

it('refreshes across tabs and updates self at the seven-day warning and expiry', async () => {
  const [root, leaf] = await identities()
  const now = Date.now()
  const ttlMs = 7 * DAY_MS + 1000
  const delegation = await signDelegation(root, leaf.did, { now, ttlMs })
  vi.useFakeTimers({ now })
  const callback = vi.fn()
  const self = createLocalPerson(leaf.did, callback)
  try {
    expect(self.get().id).toBe(leaf.did)
    saveDelegation(delegation)
    window.dispatchEvent(new StorageEvent('storage', { key: SHARED_DELEGATION_KEY }))
    expect(callback).toHaveBeenCalledTimes(1)
    expect(self.get()).toMatchObject({ id: root.did, expiresSoon: false })
    vi.advanceTimersByTime(1000)
    expect(self.get()).toMatchObject({ id: root.did, expiresSoon: true })
    vi.advanceTimersByTime(7 * DAY_MS + CLOCK_SKEW_MS + 1)
    expect(self.get()).toMatchObject({ id: leaf.did, delegation: undefined })
  } finally { self.dispose() }
})

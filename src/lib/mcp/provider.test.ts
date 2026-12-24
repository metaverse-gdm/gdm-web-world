import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Provider, ProviderStatus, SharedNodeHandle } from '@tik-choco/mistlib-mcp'
import { createProvider, fromSharedNodeScope } from '@tik-choco/mistlib-mcp'
import { deriveCatalog } from '../catalogStore'
import { createLocalPreferences } from '../localPreferences'
import { createMistNode } from '../mistClient'
import { CONNECTION_HINT_MS, createMcpController } from './provider'

vi.mock('@tik-choco/mistlib-mcp', () => ({ createProvider: vi.fn(), fromSharedNodeScope: vi.fn() }))
vi.mock('../mistClient', () => ({ localNodeId: () => 'shared-node', createMistNode: vi.fn() }))

function fakeProvider(initial: ProviderStatus = { state: 'unpaired' }) {
  let status = initial
  let listener: ((status: ProviderStatus) => void) | undefined
  function change(next: ProviderStatus) { status = next; listener?.(status) }
  return {
    get status() { return status }, change,
    registerTool: vi.fn<Provider['registerTool']>(() => () => {}),
    onStatus: vi.fn((cb: (status: ProviderStatus) => void) => { listener = cb; return () => { listener = undefined } }),
    pair: vi.fn<(code: string) => Promise<void>>(async () => { change({ state: 'connected', fingerprint: 'a'.repeat(64) }) }),
    unpair: vi.fn(async () => { change({ state: 'unpaired' }) }),
    dispose: vi.fn(async () => {}),
  }
}
let controller: ReturnType<typeof createMcpController> | undefined
const create = (preferences = createLocalPreferences()) => controller = createMcpController(preferences, () => deriveCatalog([], [], 0), vi.fn())
beforeEach(() => { localStorage.clear(); vi.resetAllMocks() })
afterEach(async () => { await controller?.dispose(); controller = undefined })

it('does not instantiate a provider or transport when off', async () => {
  const app = create()
  expect(app.get()).toMatchObject({ state: 'disabled', ready: false })
  await app.pair('ignored')
  expect(createProvider).not.toHaveBeenCalled()
  expect(fromSharedNodeScope).not.toHaveBeenCalled()
  expect(createMistNode).not.toHaveBeenCalled()
})

it('enables, pairs, unpairs, disables, and restores publication without forgetting the SDK pairing', async () => {
  const preferences = createLocalPreferences()
  const first = fakeProvider()
  const second = fakeProvider({ state: 'connecting', fingerprint: 'a'.repeat(64) })
  vi.mocked(createProvider).mockReturnValueOnce(first).mockReturnValueOnce(second)
  const app = create(preferences)
  preferences.setMcpEnabled(true)
  expect(app.get().state).toBe('starting')
  await vi.waitFor(() => expect(app.get()).toMatchObject({ state: 'unpaired', ready: true }), { timeout: 5000 })
  expect(createProvider).toHaveBeenCalledWith(expect.objectContaining({ namespace: 'gdm-world', title: 'GDM World' }))
  expect(first.registerTool.mock.calls).toHaveLength(4)
  await app.pair('one-time-code')
  expect(first.pair).toHaveBeenCalledWith('one-time-code')
  expect(app.get()).toMatchObject({ state: 'connected', fingerprint: 'a'.repeat(64) })
  await app.unpair()
  expect(first.unpair).toHaveBeenCalledOnce()
  expect(app.get()).toMatchObject({ state: 'unpaired', fingerprint: undefined })
  await app.pair('second-code')
  preferences.setMcpEnabled(false)
  expect(app.get()).toMatchObject({ state: 'disabled', ready: false })
  expect(first.dispose).toHaveBeenCalledOnce()
  expect(first.unpair).toHaveBeenCalledOnce()
  preferences.setMcpEnabled(true)
  await vi.waitFor(() => expect(app.get()).toMatchObject({ state: 'connecting', ready: true }))
  expect(createProvider).toHaveBeenCalledTimes(2)
  await app.dispose()
  expect(second.dispose).toHaveBeenCalledOnce()
  expect(preferences.get().mcpEnabled?.value).toBe(true)
}, 10_000)

it('restores enabled preference and uses an async shared room join', async () => {
  createLocalPreferences().setMcpEnabled(true)
  const joinRoomAsync = vi.fn(async () => {})
  const joinRoom = vi.fn()
  vi.mocked(createMistNode).mockReturnValue({ init: vi.fn(async () => {}), joinRoom, joinRoomAsync,
    onEvent: vi.fn(), leaveRoom: vi.fn(), sendMessage: vi.fn() })
  vi.mocked(createProvider).mockReturnValue(fakeProvider())
  const app = create()
  await vi.waitFor(() => expect(app.get().ready).toBe(true))
  const [factory, id] = vi.mocked(fromSharedNodeScope).mock.calls[0]
  expect(id).toBe('shared-node')
  const handle: SharedNodeHandle = factory(id)
  await handle.joinRoom('mcp-room')
  expect(joinRoomAsync).toHaveBeenCalledWith('mcp-room')
  expect(joinRoom).not.toHaveBeenCalled()
})

it('bounds reconnect attempts to a gateway room and blocks them after disabling publication', async () => {
  const preferences = createLocalPreferences()
  const join = vi.fn().mockRejectedValue(new Error('Public relay unavailable'))
  vi.mocked(fromSharedNodeScope).mockReturnValue({ selfNodeId: 'shared-node', join,
    leave: vi.fn(), send: vi.fn(), onMessage: vi.fn(), onPeer: vi.fn() })
  vi.mocked(createProvider).mockReturnValue(fakeProvider())
  const app = create(preferences)
  preferences.setMcpEnabled(true)
  await vi.waitFor(() => expect(app.get().ready).toBe(true))
  const { transport } = vi.mocked(createProvider).mock.calls[0][0]
  vi.useFakeTimers()
  try {
    await expect(transport.join('gateway-room')).rejects.toThrow('Public relay unavailable')
    for (const [index, delay] of [5_000, 10_000, 20_000, 40_000].entries()) {
      await vi.advanceTimersByTimeAsync(delay - 1)
      await expect(transport.join('gateway-room')).rejects.toThrow('Room retry is unavailable')
      expect(join).toHaveBeenCalledTimes(index + 1)
      await vi.advanceTimersByTimeAsync(1)
      await expect(transport.join('gateway-room')).rejects.toThrow('Public relay unavailable')
    }
    await vi.advanceTimersByTimeAsync(180_000)
    await expect(transport.join('gateway-room')).rejects.toThrow('Room retry is unavailable')
    expect(join).toHaveBeenCalledTimes(5)
    await expect(transport.join('new-gateway-room')).rejects.toThrow('Public relay unavailable')
    preferences.setMcpEnabled(false)
    await vi.advanceTimersByTimeAsync(5_000)
    await expect(transport.join('new-gateway-room')).rejects.toThrow('Room released')
    expect(join).toHaveBeenCalledTimes(6)
  } finally { vi.useRealTimers() }
})

it('does not create a disabled provider after an in-flight SDK load', async () => {
  const preferences = createLocalPreferences()
  const app = create(preferences)
  preferences.setMcpEnabled(true)
  preferences.setMcpEnabled(false)
  await new Promise(resolve => setTimeout(resolve, 10))
  expect(createProvider).not.toHaveBeenCalled()
  expect(app.get().state).toBe('disabled')
})

it('stops publication when another tab turns the local setting off', async () => {
  const preferences = createLocalPreferences()
  const provider = fakeProvider()
  vi.mocked(createProvider).mockReturnValue(provider)
  const app = create(preferences)
  preferences.setMcpEnabled(true)
  await vi.waitFor(() => expect(app.get().ready).toBe(true))
  createLocalPreferences().setMcpEnabled(false)
  window.dispatchEvent(new StorageEvent('storage', { key: 'gdm-world:preferences:v1' }))
  expect(app.get()).toMatchObject({ state: 'disabled', ready: false })
  expect(provider.dispose).toHaveBeenCalledOnce()
})

it('isolates provider initialization and operation failures and permits retry', async () => {
  const preferences = createLocalPreferences()
  const provider = fakeProvider()
  provider.pair.mockRejectedValueOnce(new Error('invalid code'))
  vi.mocked(createProvider).mockImplementationOnce(() => { throw new Error('unavailable') }).mockReturnValueOnce(provider)
  const app = create(preferences)
  preferences.setMcpEnabled(true)
  await vi.waitFor(() => expect(app.get()).toMatchObject({ state: 'error', ready: false }))
  preferences.setMcpEnabled(false)
  preferences.setMcpEnabled(true)
  await vi.waitFor(() => expect(app.get().ready).toBe(true))
  await app.pair('invalid')
  expect(app.get()).toMatchObject({ operationError: true, busy: false })
  await app.pair('valid')
  expect(app.get()).toMatchObject({ operationError: false, busy: false, state: 'connected' })
})

it('disposes a partially initialized provider when tool registration fails', async () => {
  const preferences = createLocalPreferences()
  const provider = fakeProvider()
  provider.registerTool.mockImplementationOnce(() => { throw new Error('schema failure') })
  vi.mocked(createProvider).mockReturnValue(provider)
  const app = create(preferences)
  preferences.setMcpEnabled(true)
  await vi.waitFor(() => expect(app.get()).toMatchObject({ state: 'error', ready: false }))
  expect(provider.dispose).toHaveBeenCalledOnce()
})

it('registers write tools only with permission, and removes them on local or cross-tab disable', async () => {
  const preferences = createLocalPreferences()
  const provider = fakeProvider()
  const remove = vi.fn()
  provider.registerTool.mockImplementation(() => remove)
  vi.mocked(createProvider).mockReturnValue(provider)
  controller = createMcpController(preferences, () => deriveCatalog([], [], 0), vi.fn(), {
    selfId: () => 'self', saveProject: vi.fn(),
  })
  preferences.setMcpEnabled(true)
  await vi.waitFor(() => expect(controller?.get().ready).toBe(true))
  expect(provider.registerTool).toHaveBeenCalledTimes(4)
  preferences.setMcpWriteEnabled(true)
  expect(provider.registerTool.mock.calls.slice(4).map(call => call[0])).toEqual(['project.create', 'project.update'])
  expect(createLocalPreferences().get().mcpWriteEnabled?.value).toBe(true)
  createLocalPreferences().setMcpWriteEnabled(false)
  window.dispatchEvent(new StorageEvent('storage', { key: 'gdm-world:preferences:v1' }))
  expect(remove).toHaveBeenCalledTimes(2)
  expect(preferences.get().mcpWriteEnabled?.value).toBe(false)
  expect(provider.dispose).not.toHaveBeenCalled()
  preferences.setMcpWriteEnabled(true)
  expect(provider.registerTool).toHaveBeenCalledTimes(8)
  preferences.setMcpWriteEnabled(false)
  expect(remove).toHaveBeenCalledTimes(4)
})

it('notices when a paired mistl stays out of reach, through retries, until it connects', async () => {
  const preferences = createLocalPreferences()
  const fingerprint = 'a'.repeat(64)
  const provider = fakeProvider({ state: 'connecting', fingerprint })
  vi.mocked(createProvider).mockReturnValueOnce(provider)
  const app = create(preferences)
  preferences.setMcpEnabled(true)
  await vi.waitFor(() => expect(app.get().ready).toBe(true), { timeout: 5000 })
  provider.change({ state: 'connected', fingerprint })
  vi.useFakeTimers()
  try {
    provider.change({ state: 'connecting', fingerprint })
    vi.advanceTimersByTime(CONNECTION_HINT_MS / 2)
    provider.change({ state: 'error', fingerprint })
    provider.change({ state: 'connecting', fingerprint })
    expect(app.get().stalled).toBe(false)
    vi.advanceTimersByTime(CONNECTION_HINT_MS / 2)
    expect(app.get().stalled).toBe(true)
    provider.change({ state: 'connected', fingerprint })
    expect(app.get().stalled).toBe(false)
  } finally { vi.useRealTimers() }
})

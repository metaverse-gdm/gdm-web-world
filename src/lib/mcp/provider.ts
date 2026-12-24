import type { Provider, ProviderStatus } from '@tik-choco/mistlib-mcp'
import type { Catalog } from '../catalogStore'
import type { createLocalPreferences } from '../localPreferences'
import type { LibraryAgent } from '../library/agent'
import { createMistNode, localNodeId } from '../mistClient'
import { createConnectionBudget } from '../reconnect'
import { createProjectWriter } from './write'
import type { ProjectApproval, ProjectWriteAccess } from './write'

export type McpView = {
  state: ProviderStatus['state'] | 'disabled' | 'starting'
  fingerprint?: string
  ready: boolean
  busy: boolean
  operationError: boolean
  /** Still connecting after a while, so mistl may be closed. */
  stalled: boolean
}
/** The delay the SDK's own guide uses. */
export const CONNECTION_HINT_MS = 30_000

/** Owns an optional Provider for the runtime, without loading the SDK while disabled. */
export function createMcpController(preferences: ReturnType<typeof createLocalPreferences>, getCatalog: () => Catalog, changed: () => void,
  writeAccess?: Pick<ProjectWriteAccess, 'selfId' | 'saveProject'>, library?: Pick<LibraryAgent, 'registerTools' | 'owns'>) {
  let view: McpView = { state: 'disabled', ready: false, busy: false, operationError: false, stalled: false }
  let provider: Provider | undefined
  let offStatus: (() => void) | undefined
  let teardown = Promise.resolve()
  let enabled = false
  let disposed = false
  let generation = 0
  let registerWrites: (() => () => void) | undefined
  let removeWrites: (() => void) | undefined
  const writeAllowed = () => !disposed && enabled && (preferences.get().mcpWriteEnabled?.value ?? false)
  const writer = writeAccess && createProjectWriter({ ...writeAccess, getCatalog, changed, allowed: writeAllowed })

  function syncWrites() {
    if (writeAllowed()) {
      if (!removeWrites && registerWrites) removeWrites = registerWrites()
    } else {
      writer?.cancelAll()
      removeWrites?.()
      removeWrites = undefined
    }
  }

  let stallTimer: ReturnType<typeof setTimeout> | undefined
  /** Retries pass through `error`, so only reaching another state ends the wait. */
  function watchStall() {
    const waiting = !!view.fingerprint && (view.state === 'connecting' || view.state === 'error')
    if (!waiting) {
      clearTimeout(stallTimer)
      stallTimer = undefined
      view = { ...view, stalled: false }
    } else stallTimer ??= setTimeout(() => update({ stalled: true }), CONNECTION_HINT_MS)
  }
  function update(patch: Partial<McpView>) {
    view = { ...view, ...patch }
    watchStall()
    changed()
  }
  function stop() {
    writer?.cancelAll()
    removeWrites?.()
    removeWrites = undefined
    registerWrites = undefined
    offStatus?.()
    offStatus = undefined
    const previous = provider
    provider = undefined
    if (previous) {
      // dispose() immediately aborts in-flight pairing and publication. Wait for
      // room/lock release before creating another provider on a rapid toggle.
      teardown = Promise.allSettled([teardown, previous.dispose()]).then(() => {})
    }
  }
  async function start(token: number) {
    try {
      await teardown
      const [sdk, tools] = await Promise.all([import('@tik-choco/mistlib-mcp'), import('./tools')])
      if (disposed || !enabled || generation !== token) return
      const source = sdk.fromSharedNodeScope(() => {
        const handle = createMistNode()
        return { ...handle, joinRoom: handle.joinRoomAsync }
      }, localNodeId())
      let room: string | undefined
      let budget = createConnectionBudget()
      const transport: typeof source = {
        ...source,
        async join(requestedRoom) {
          if (disposed || !enabled || generation !== token) throw new Error('Room released')
          if (requestedRoom !== room) {
            room = requestedRoom
            budget = createConnectionBudget()
          }
          const attempt = budget
          if (!attempt.take()) throw new Error('Room retry is unavailable')
          try { await source.join(requestedRoom) }
          finally { attempt.finished() }
        },
      }
      const next = sdk.createProvider({ namespace: tools.MCP_NAMESPACE, title: 'GDM World', transport,
        confirm: request => provider === next && next.status.state === 'connected'
          // Library posts have their own approval list, which outlives a single call.
          ? library?.owns(request.name) || (writer?.confirm(request, next.status.fingerprint ?? '') ?? false) : false })
      provider = next
      tools.registerCatalogTools(next, getCatalog)
      library?.registerTools(next, tools.toolError)
      if (writer) registerWrites = () => tools.registerWriteTools(next, getCatalog, writer)
      syncWrites()
      offStatus = next.onStatus(status => {
        if (provider === next) {
          if (status.state === 'connected' || status.state === 'unpaired') budget.reset()
          if (status.state !== 'connected' || (view.fingerprint && status.fingerprint !== view.fingerprint)) writer?.cancelAll()
          update({ state: status.state, fingerprint: status.fingerprint })
        }
      })
      update({ state: next.status.state, fingerprint: next.status.fingerprint, ready: true })
    } catch {
      if (disposed || !enabled || generation !== token) return
      stop()
      update({ state: 'error', fingerprint: undefined, ready: false })
    }
  }
  function sync() {
    const next = !disposed && (preferences.get().mcpEnabled?.value ?? false)
    if (enabled === next) {
      try { syncWrites() }
      catch { stop(); update({ state: 'error', fingerprint: undefined, ready: false }) }
      return
    }
    enabled = next
    const token = ++generation
    if (!enabled) stop()
    update({ state: enabled ? 'starting' : 'disabled', fingerprint: undefined, ready: false, busy: false, operationError: false })
    if (enabled) void start(token)
  }
  async function perform(operation: (active: Provider) => Promise<void>) {
    const active = provider
    if (!active || !view.ready || view.busy) return
    update({ busy: true, operationError: false })
    try { await operation(active) }
    catch (error) {
      console.warn('[mcp] operation failed', error)
      if (provider === active) update({ operationError: true })
    }
    finally { if (provider === active) update({ busy: false }) }
  }
  const unsubscribe = preferences.subscribe(sync)
  const stopWatching = preferences.watchMcpEnabled()
  sync()
  return {
    get: () => view,
    getApproval: () => writer?.getApproval(),
    decide: (approval: ProjectApproval, accepted: boolean) => writer?.decide(approval, accepted),
    pair: (code: string) => perform(active => active.pair(code)),
    unpair: () => perform(active => { writer?.cancelAll(); return active.unpair() }),
    dispose() {
      disposed = true
      unsubscribe()
      stopWatching()
      sync()
      return teardown
    },
  }
}

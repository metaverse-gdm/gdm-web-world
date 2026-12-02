export const VRM_CONCURRENCY = 2
export const VRM_DESKTOP_CAP = 12
export const VRM_MOBILE_CAP = 4

type Target = { id: string; ref: string }
type Cached<T> = { ref: string; model: T }

/** Exclusive instances: VRM skeletons and spring bones cannot be shared by
 * two actors. Reuse inactive parsed instances by full ref (including key). */
export function createVrmQueue<T>({ load, release, change, warn = () => console.warn('Plaza avatar unavailable'),
  concurrency = VRM_CONCURRENCY }: {
  load(ref: string): Promise<T>
  release(model: T): void
  change(id: string, model?: T): void
  warn?(): void
  concurrency?: number
}) {
  let targets = new Map<string, string>()
  let requested = new Set<string>()
  let cap = 0, disposed = false, paused = true
  const active = new Map<string, Cached<T>>()
  const pending = new Map<string, string>()
  const idle: Cached<T>[] = []
  const failed = new Set<string>()
  function markFailed(ref: string) {
    if (!failed.has(ref)) { failed.add(ref); warn() }
  }

  function trim() {
    while (idle.length && active.size + idle.length + pending.size > cap) release(idle.shift()!.model)
  }
  function retire(id: string, entry: Cached<T>) {
    active.delete(id)
    change(id)
    idle.push(entry)
  }
  function pump() {
    if (disposed || paused) return
    for (const [id, ref] of targets) {
      if (active.has(id) || pending.has(id) || failed.has(ref)) continue
      const cached = idle.findIndex(entry => entry.ref === ref)
      if (cached >= 0) {
        const entry = idle.splice(cached, 1)[0]
        active.set(id, entry)
        change(id, entry.model)
        continue
      }
      if (pending.size >= concurrency) continue
      pending.set(id, ref)
      trim()
      void Promise.resolve().then(() => load(ref)).then(model => {
        if (disposed) { release(model); return }
        const entry = { ref, model }
        if (targets.get(id) === ref) {
          active.set(id, entry)
          change(id, model)
        } else if (requested.has(ref)) idle.push(entry)
        else release(model)
      }, () => {
        if (!disposed && requested.has(ref)) markFailed(ref)
      }).finally(() => {
        pending.delete(id)
        trim()
        pump()
      })
    }
  }
  return {
    setTargets(next: readonly Target[], limit: number) {
      if (disposed) return
      cap = limit
      requested = new Set(next.map(target => target.ref))
      targets = new Map(next.slice(0, limit).map(({ id, ref }) => [id, ref]))
      for (const [id, entry] of active) if (targets.get(id) !== entry.ref) retire(id, entry)
      for (let i = idle.length - 1; i >= 0; i--) if (!requested.has(idle[i].ref)) release(idle.splice(i, 1)[0].model)
      for (const key of failed) if (!requested.has(key)) failed.delete(key)
      trim()
      pump()
    },
    setPaused(value: boolean) {
      if (value === paused) return
      paused = value
      pump()
    },
    fail(id: string) {
      const entry = active.get(id)
      if (!entry) return
      active.delete(id)
      markFailed(entry.ref)
      change(id)
      release(entry.model)
      pump()
    },
    dispose() {
      if (disposed) return
      disposed = true
      targets.clear()
      for (const [id, entry] of active) { change(id); release(entry.model) }
      for (const entry of idle) release(entry.model)
      active.clear(); idle.length = 0; failed.clear()
    },
  }
}

export const RECONNECT_DELAYS_MS = [5_000, 10_000, 20_000, 40_000] as const

// Gate callers that bring their own scheduling, including the vault SDK.
export function createConnectionBudget() {
  let attempts = 0
  let nextAt = 0
  let inFlight = false
  const exhausted = () => attempts > RECONNECT_DELAYS_MS.length
  return {
    exhausted,
    take() {
      if (inFlight || exhausted() || Date.now() < nextAt) return false
      attempts++
      inFlight = true
      return true
    },
    finished() {
      inFlight = false
      nextAt = Date.now() + (RECONNECT_DELAYS_MS[attempts - 1] ?? 0)
    },
    reset() { attempts = 0; nextAt = 0 },
  }
}

export const CENTER_IDLE_MS = 400
export const CENTER_MIN_VISIBLE = .6

type Candidate<T> = { value: T; top: number; bottom: number; visible: number }

/** Choose the closest sufficiently visible thumbnail, retaining DOM order on ties. */
export function selectCenteredCard<T>(candidates: readonly Candidate<T>[], viewportHeight: number): T | undefined {
  let closest: T | undefined
  let distance = Infinity
  for (const { value, top, bottom, visible } of candidates) {
    if (visible < CENTER_MIN_VISIBLE || bottom <= top) continue
    const next = Math.abs((top + bottom - viewportHeight) / 2)
    if (next < distance) { closest = value; distance = next }
  }
  return closest
}

type OnSelection = (target?: HTMLElement) => void
const dialogSelector = 'dialog[open], [role="dialog"]:not([hidden])'

// A page can have several grids (e.g. exact and similar tag matches). Share
// one observer and idle timer so only one thumbnail can be selected overall.
function createObserver() {
  const targets = new Map<HTMLElement, OnSelection>()
  const visible = new Set<HTMLElement>()
  let active: HTMLElement | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let blocked = !!document.querySelector(dialogSelector)

  function select(next?: HTMLElement) {
    if (next === active) return
    const previous = active
    active = next
    if (previous) targets.get(previous)?.()
    if (next) targets.get(next)?.(next)
  }

  function update(entries: IntersectionObserverEntry[]) {
    for (const entry of entries) {
      const target = entry.target as HTMLElement
      if (!targets.has(target)) continue
      if (entry.isIntersecting && entry.intersectionRatio >= CENTER_MIN_VISIBLE) visible.add(target)
      else visible.delete(target)
    }
  }

  function choose() {
    update(observer?.takeRecords() ?? [])
    if (blocked || document.hidden) { select(); return }
    const height = window.innerHeight
    const width = window.innerWidth
    const candidates = Array.from(observer ? visible : targets.keys(), value => {
      const { top, bottom, left, right } = value.getBoundingClientRect()
      const area = (bottom - top) * (right - left)
      const intersection = Math.max(0, Math.min(bottom, height) - Math.max(top, 0)) *
        Math.max(0, Math.min(right, width) - Math.max(left, 0))
      return { value, top, bottom, visible: area > 0 ? intersection / area : 0 }
    })
    // In the rare case of a tie, prefer the earlier thumbnail in the page.
    candidates.sort((a, b) => a.value === b.value ? 0 : a.value.compareDocumentPosition(b.value) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
    select(selectCenteredCard(candidates, height))
  }

  const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    update(entries)
    if (timer === undefined) choose()
  }, { threshold: [0, CENTER_MIN_VISIBLE] }) : undefined

  function resetIdle() {
    select()
    clearTimeout(timer)
    timer = undefined
    if (!blocked && !document.hidden) timer = setTimeout(() => { timer = undefined; choose() }, CENTER_IDLE_MS)
  }

  // Dialogs include the native modal and the reaction picker portal. Mutations
  // don't cause geometry reads; only a change in open state restarts selection.
  const mutation = new MutationObserver(() => {
    const next = !!document.querySelector(dialogSelector)
    if (next !== blocked) { blocked = next; resetIdle() }
  })
  mutation.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'hidden', 'role'] })
  window.addEventListener('scroll', resetIdle, { passive: true, capture: true })
  window.addEventListener('resize', resetIdle, { passive: true })
  document.addEventListener('visibilitychange', resetIdle)

  return {
    setTargets(previous: Set<HTMLElement>, next: Set<HTMLElement>, onSelection: OnSelection) {
      for (const target of previous) if (!next.has(target)) {
        if (target === active) select()
        observer?.unobserve(target)
        targets.delete(target)
        visible.delete(target)
      }
      for (const target of next) if (!previous.has(target)) {
        targets.set(target, onSelection)
        observer?.observe(target)
      }
      resetIdle()
    },
    dispose() {
      clearTimeout(timer)
      observer?.disconnect()
      mutation.disconnect()
      window.removeEventListener('scroll', resetIdle, true)
      window.removeEventListener('resize', resetIdle)
      document.removeEventListener('visibilitychange', resetIdle)
    },
  }
}

let shared: ReturnType<typeof createObserver> | undefined
let subscribers = 0

export function observeCenteredCards(onSelection: OnSelection) {
  const observer = shared ??= createObserver()
  subscribers++
  let targets = new Set<HTMLElement>()
  function setTargets(next: Iterable<HTMLElement>) {
    const elements = new Set(next)
    observer.setTargets(targets, elements, onSelection)
    targets = elements
  }
  return {
    setTargets,
    dispose() {
      setTargets([])
      if (--subscribers === 0) { observer.dispose(); shared = undefined }
    },
  }
}

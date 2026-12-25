import { useLayoutEffect, useState } from 'preact/hooks'
import { flushSync } from 'preact/compat'
import type { TargetedMouseEvent } from 'preact'
import { bounded, LIMITS, validDid, validId } from '../lib/wires'
import { tagText } from '../lib/tags'
import { developersPageEnabled } from '../config'

export function readRoute(hash: string) {
  if (!hash || hash === '#/' || hash === '#') return { page: 'garden' } as const
  // Retired launch links still open the Garden.
  if (hash === '#garden-tc-apps' || /^#\/apps\/[a-z0-9-]+$/.test(hash)) return { page: 'garden' } as const
  // Favorites became part of HOME; old bookmarks still arrive there.
  if (hash === '#/home' || hash === '#/favorites') return { page: 'home' } as const
  if (hash === '#/plaza') return { page: 'plaza' } as const
  if (hash === '#/works' || hash === '#works-tc-apps') return { page: 'catalog' } as const
  // Keep query-bearing links to the former catalog home usable.
  if (hash.startsWith('#/?') || hash.startsWith('#/works?')) return { page: 'catalog', search: hash.slice(hash.indexOf('?') + 1) } as const
  if (hash === '#/people') return { page: 'people' } as const
  if (hash === '#/new') return { page: 'new' } as const
  if (hash === '#/admin') return { page: 'admin' } as const
  if (hash === '#/settings') return { page: 'settings' } as const
  if (hash === '#/developers' && developersPageEnabled()) return { page: 'developers' } as const
  if (hash === '#/library') return { page: 'library' } as const
  if (hash === '#/library/skills') return { page: 'library-skills' } as const
  if (hash === '#/library/agent') return { page: 'library-agent' } as const
  if (hash === '#/library/api') return { page: 'library-api' } as const
  const thread = /^#\/library\/t\/([^/]+)$/.exec(hash)
  if (thread && validId(thread[1])) return { page: 'library-thread', id: thread[1] } as const
  if (hash === '#/groups') return { page: 'groups' } as const
  if (hash === '#/g/new') return { page: 'group-new' } as const
  const group = /^#\/g\/([^/]+)(\/edit)?$/.exec(hash)
  if (group && validId(group[1])) return { page: group[2] ? 'group-edit' : 'group', id: group[1] } as const
  const person = /^#\/u\/([^/]+)$/.exec(hash)
  if (person && validDid(person[1])) return { page: 'person', id: person[1] } as const
  const tag = /^#\/tag\/([^/]+)$/.exec(hash)
  if (tag) {
    try {
      const id = decodeURIComponent(tag[1])
      if (bounded(id, LIMITS.tag) && id.trim() === id) return { page: 'tag', id } as const
    } catch { /* Invalid URI escapes are missing routes. */ }
  }
  const feedback = /^#\/p\/([^/]+)\/feedback$/.exec(hash)
  if (feedback && validId(feedback[1])) return { page: 'feedback', id: feedback[1] } as const
  const match = /^#\/(p|edit)\/([^/]+)$/.exec(hash)
  if (match && validId(match[2])) return { page: match[1] === 'p' ? 'detail' : 'edit', id: match[2] } as const
  return { page: 'missing' } as const
}

export function isCatalogRoute({ page }: ReturnType<typeof readRoute>) {
  return page === 'garden' || page === 'catalog' || page === 'detail' || page === 'person' || page === 'group' || page === 'tag'
}

/** The project dialog opens over catalog pages and HOME without moving the page behind it. */
function keepsScroll(previous: ReturnType<typeof readRoute>, next: ReturnType<typeof readRoute>) {
  return isCatalogRoute(previous) && isCatalogRoute(next)
    || previous.page === 'home' && next.page === 'detail' || previous.page === 'detail' && next.page === 'home'
}

export const personHref = (did: string) => `#/u/${did}`
/** Opens only the review form, without counting as a view of the work. Games link here, so keep it stable. */
export const feedbackHref = (projectId: string) => `#/p/${projectId}/feedback`
export const threadHref = (threadId: string) => `#/library/t/${threadId}`
export const groupHref = (groupId: string) => `#/g/${groupId}`
export const tagHref = (tag: string) => `#/tag/${encodeURIComponent(tagText(tag))}`

export function openProjectFromCatalog(projectId: string) {
  const hash = `#/p/${projectId}`
  history.pushState({ catalogProject: hash }, '', hash)
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

export function closeProjectRoute(projectId: string) {
  const hash = `#/p/${projectId}`
  if (location.hash !== hash) return
  if (history.state?.catalogProject === hash) history.back()
  else {
    history.replaceState(history.state, '', '#/works')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  }
}

/** Update the hash and the rendered route together inside the snapshot callback. */
export function plazaLink(event: TargetedMouseEvent<HTMLAnchorElement>) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  const hash = event.currentTarget.hash
  if (!document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  event.preventDefault()
  const navigate = () => flushSync(() => {
    history.pushState(null, '', hash)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  try {
    const transition = document.startViewTransition(navigate)
    void transition.ready.catch(() => { /* A skipped snapshot still navigates. */ })
    void transition.finished.catch(() => { /* The route update can reject. */ })
  } catch {
    navigate()
  }
}

/** The current route, with a retired address rewritten in place. */
function currentRoute() {
  if (location.hash === '#/favorites') history.replaceState(history.state, '', '#/home')
  return readRoute(location.hash)
}

export function useHashRoute() {
  const [navigation, setNavigation] = useState(() => ({
    route: currentRoute(),
    betweenGardenAndPlaza: false,
  }))
  useLayoutEffect(() => {
    let previous = readRoute(location.hash)
    function changed() {
      const next = currentRoute()
      if (!keepsScroll(previous, next)) window.scrollTo(0, 0)
      const previousPage = previous.page
      previous = next
      setNavigation(current => ({
        route: next,
        betweenGardenAndPlaza: previousPage === next.page ? current.betweenGardenAndPlaza
          : (previousPage === 'garden' && next.page === 'plaza') || (previousPage === 'plaza' && next.page === 'garden'),
      }))
    }
    window.addEventListener('hashchange', changed)
    return () => window.removeEventListener('hashchange', changed)
  }, [])
  return navigation
}

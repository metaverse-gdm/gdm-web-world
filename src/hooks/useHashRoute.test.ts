import { expect, it } from 'vitest'
import { isCatalogRoute, readRoute, tagHref, threadHref } from './useHashRoute'
import { LIMITS } from '../lib/wires'

it.each([['', 'garden'], ['#/', 'garden'], ['#/plaza', 'plaza'], ['#/works', 'catalog'], ['#/people', 'people'], ['#/groups', 'groups']])('routes %s to %s', (hash, page) => {
  expect(readRoute(hash)).toEqual({ page })
})

it('keeps bookmarked catalog search hashes usable', () => {
  expect(readRoute('#/?q=game&tag=RPG')).toEqual({ page: 'catalog', search: 'q=game&tag=RPG' })
  expect(readRoute('#/works?q=game')).toEqual({ page: 'catalog', search: 'q=game' })
})

it('sends old favorites bookmarks to HOME', () => {
  expect(readRoute('#/favorites')).toEqual({ page: 'home' })
  expect(isCatalogRoute(readRoute('#/favorites'))).toBe(false)
})

it.each(['RPG', '日本語', '中文 游戏', 'A/B & C#100%', '🎮'])('round-trips tag %s through a catalog route', tag => {
  const route = readRoute(tagHref(tag))
  expect(route).toEqual({ page: 'tag', id: tag })
  expect(isCatalogRoute(route)).toBe(true)
})

it.each(['#/tag/', '#/tag', '#/tag/a/b', '#/tag/%ZZ', '#/tag/%E0%A4', '#/tag/%20', '#/tag/%20abc', `#/tag/${'a'.repeat(LIMITS.tag + 1)}`])('rejects malformed tag route %s', hash => {
  expect(readRoute(hash)).toEqual({ page: 'missing' })
})

it('routes the library', () => {
  const id = '7f1b1a3e-6f5b-4c0e-9d43-0f6f0a1f3a10'
  expect(readRoute(threadHref(id))).toEqual({ page: 'library-thread', id })
  expect(['#/library', '#/library/skills', '#/library/agent', '#/library/api'].map(hash => readRoute(hash).page))
    .toEqual(['library', 'library-skills', 'library-agent', 'library-api'])
  expect(readRoute('#/library/t/nope').page).toBe('missing')
})

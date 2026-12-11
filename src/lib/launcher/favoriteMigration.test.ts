import { afterEach, beforeEach, expect, it } from 'vitest'
import { identities, upsert } from '../../test/fixtures'
import { createLocalPreferences } from '../localPreferences'
import type { ProjectRecord } from '../wires'
import { migrateFavorites, unmovedFavorites, pendingWorkFavorites } from './favoriteMigration'
import { homeStore } from './homeStore'

const FAVORITES = 'gdm-world:favorites:v1'
const WORK = '190b17ef-7ad2-43e4-b374-351e89cc5c44'
const NO_URL = '190b17ef-7ad2-43e4-b374-351e89cc5c45'

beforeEach(() => localStorage.clear())
afterEach(() => localStorage.clear())

const favorites = () => createLocalPreferences().getFavorites()
const urls = () => homeStore.get().items.map(item => item.url)

it('moves addresses without a catalog, for new and legacy IDs', () => {
  homeStore.add({ url: 'https://x.example:8080/Docs', title: 'Docs' })
  createLocalPreferences().addFavorites(['url:x.example/docs', 'url:y.example:81/A#/b', 'url:tik-choco.github.io/tc-chat'])
  const stored = localStorage.getItem(FAVORITES)
  migrateFavorites(favorites(), undefined, 'en')
  // The legacy ID finds the existing shortcut instead of adding a second, lowercased one.
  expect(urls()).toEqual(['https://x.example:8080/Docs', 'https://y.example:81/A#/b', 'https://tik-choco.github.io/tc-chat/'])
  expect(localStorage.getItem(FAVORITES)).toBe(stored)

  homeStore.remove(homeStore.get().items[1].id)
  migrateFavorites(favorites(), undefined, 'en')
  expect(urls()).toHaveLength(2)
})

it('keeps catalog works pending until the catalog has them', async () => {
  const [author] = await identities()
  const work = await upsert(author, { projectId: WORK, title: 'World', gameUrl: 'https://play.example/' })
  const bare = { ...await upsert(author, { projectId: NO_URL, title: 'Bare' }), url: '', gameUrl: undefined }
  createLocalPreferences().addFavorites([WORK, NO_URL])

  migrateFavorites(favorites(), undefined, 'en')
  migrateFavorites(favorites(), new Map(), 'en')
  expect(urls()).toEqual([])
  expect(pendingWorkFavorites(favorites())).toBe(2)

  migrateFavorites(favorites(), new Map<string, ProjectRecord>([[WORK, work], [NO_URL, bare]]), 'en')
  expect(homeStore.get().items).toMatchObject([{ workId: WORK, url: 'https://play.example/', title: 'World' }])
  expect(pendingWorkFavorites(favorites())).toBe(0)
  expect([...favorites()]).toEqual([WORK, NO_URL])

  homeStore.remove(homeStore.get().items[0].id)
  migrateFavorites(favorites(), new Map([[WORK, work]]), 'en')
  expect(urls()).toEqual([])
  // Exports leave out moved favorites, so a removed one does not return on another device.
  expect(unmovedFavorites(favorites())).toEqual([])
})

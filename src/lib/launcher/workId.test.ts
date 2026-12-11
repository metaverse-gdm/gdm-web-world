import { afterEach, beforeEach, expect, it } from 'vitest'
import { createLocalPreferences } from '../localPreferences'
import { findAppGuide } from './appGuide'
import registry from './tcRegistry.json'
import { isHomeUrl, isUrlWorkId, urlWorkId, validWorkId } from './workId'

const FAVORITES = 'gdm-world:favorites:v1'
const PROJECT = '190b17ef-7ad2-43e4-b374-351e89cc5c44'

beforeEach(() => localStorage.clear())
afterEach(() => localStorage.clear())

it('derives one work ID for equivalent addresses', () => {
  expect(urlWorkId('HTTP://Example.com/App/?q=1')).toBe('url:example.com/App?q=1')
  expect(urlWorkId('https://example.com/App?q=1')).toBe('url:example.com/App?q=1')
  expect(validWorkId(PROJECT)).toBe(true)
  expect(validWorkId('url:example.com')).toBe(true)
  for (const bad of ['url:', 'url:a b', `url:${'a'.repeat(7000)}`, 'example.com', 3]) expect(isUrlWorkId(bad)).toBe(false)
})

it('only lets http(s) addresses without credentials onto HOME', () => {
  expect(isHomeUrl('https://example.com/')).toBe(true)
  for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://example.com', 'https://user:pw@example.com', 'https://']) {
    expect(isHomeUrl(bad), bad).toBe(false)
  }
})

it('keeps old favorite arrays and accepts URL work IDs', () => {
  localStorage.setItem(FAVORITES, JSON.stringify([PROJECT, 'junk']))
  const preferences = createLocalPreferences()
  expect([...preferences.getFavorites()]).toEqual([PROJECT])
  preferences.addFavorites(['url:example.com', 'not a work'])
  expect(JSON.parse(localStorage.getItem(FAVORITES)!)).toEqual([PROJECT, 'url:example.com'])
  // Another instance in this tab sees the change.
  const other = createLocalPreferences()
  other.addFavorites(['url:other.example'])
  expect([...preferences.getFavorites()]).toEqual([PROJECT, 'url:example.com', 'url:other.example'])
})

it('has a guide for registry apps and matches addresses loosely', () => {
  expect(registry).toHaveLength(19)
  expect(registry.every(app => isHomeUrl(app.url) && app.title)).toBe(true)
  expect(findAppGuide('http://tik-choco.github.io/tc-chat')?.purposes).toEqual(['connect'])
})

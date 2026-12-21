import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createHomeStore, parseHomeState } from './homeStore'

const KEY = 'gdm-world:home:v1'
const item = (id: string, url: string) => ({ id, url, title: id, hostname: new URL(url).hostname, addedAt: 10 })
const titles = (store: ReturnType<typeof createHomeStore>) => store.get().items.map(entry => entry.title)

beforeEach(() => localStorage.clear())
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

it('drops invalid items and settings one by one', () => {
  const state = parseHomeState({ v: 1, items: [
    item('a', 'https://a.example/'),
    { ...item('b', 'https://b.example/'), url: 'javascript:alert(1)' },
    { ...item('c', 'https://c.example/'), title: '' },
    { ...item('a', 'https://duplicate-id.example/') },
    { ...item('d', 'https://d.example/'), workId: 'nonsense' },
    null,
  ], settings: { backgroundUrl: 'mist:bafyabc', tileStyle: 'neon', accentColor: '#12AbEf' } })
  expect(state.items.map(entry => entry.id)).toEqual(['a', 'd'])
  expect(state.items[1]).not.toHaveProperty('workId')
  expect(state.settings).toEqual({ backgroundUrl: 'mist:bafyabc', tileStyle: 'standard', accentColor: '#12AbEf' })
  expect(parseHomeState('broken').items).toEqual([])
})

it('keeps the display order across instances and rejects duplicates', () => {
  const store = createHomeStore()
  for (const name of ['one', 'two', 'three']) store.add({ url: `https://${name}.example/`, title: name })
  store.add({ url: 'http://ONE.example', title: 'again' })
  expect(titles(store)).toEqual(['one', 'two', 'three'])
  store.move(store.get().items[2].id, 0)
  expect(titles(createHomeStore())).toEqual(['three', 'one', 'two'])
  store.remove(store.get().items[1].id)
  expect(titles(createHomeStore())).toEqual(['three', 'two'])
  const [first, second] = store.get().items
  expect(store.update(second.id, { url: first.url, title: 'clash' })).toBe(false)
  expect(store.update(second.id, { url: 'https://moved.example/', title: 'moved' })).toBe(true)
  expect(createHomeStore().get().items[1]).toMatchObject({ title: 'moved', hostname: 'moved.example' })
})

it('follows catalog addresses and titles without taking another shortcut\'s address', () => {
  const store = createHomeStore()
  const [one, two, three] = [4, 5, 6].map(n => `190b17ef-7ad2-43e4-b374-351e89cc5c4${n}`)
  store.add({ url: 'https://old.example/', title: 'Old', workId: one })
  store.add({ url: 'https://mine.example/', title: 'Catalog name', workId: two })
  store.update(store.get().items[1].id, { url: 'https://mine.example/', title: 'My name' })
  store.add({ url: 'https://c.example/', title: 'C', workId: three })
  store.add({ url: 'https://taken.example/', title: 'Taken' })
  const catalog: Record<string, { url: string; title: string }> = {
    [one]: { url: 'https://new.example/app', title: 'New' },
    [two]: { url: 'https://moved.example/', title: 'Renamed in catalog' },
    [three]: { url: 'https://taken.example', title: 'C2' },
  }
  const listener = vi.fn()
  const stop = store.subscribe(listener)
  store.syncWorks(id => catalog[id])
  expect(createHomeStore().get().items).toMatchObject([
    { url: 'https://new.example/app', hostname: 'new.example', title: 'New' },
    { url: 'https://moved.example/', hostname: 'moved.example', title: 'My name', customTitle: true },
    { url: 'https://c.example/', title: 'C' },
    { url: 'https://taken.example/', title: 'Taken' },
  ])
  expect(listener).toHaveBeenCalledOnce()
  store.syncWorks(id => catalog[id])
  store.syncWorks(() => undefined)
  expect(listener).toHaveBeenCalledOnce()
  stop()
})

it('follows a catalog title at the same address and keeps the viewer\'s own name', () => {
  const store = createHomeStore()
  const [one, two] = [7, 8].map(n => `190b17ef-7ad2-43e4-b374-351e89cc5c4${n}`)
  store.add({ url: 'https://same.example/', title: 'Old title', workId: one })
  store.add({ url: 'https://mine.example/', title: 'Catalog name', workId: two })
  store.update(store.get().items[1].id, { url: 'https://mine.example/', title: 'My name' })
  const catalog: Record<string, { url: string; title: string }> = {
    [one]: { url: 'https://same.example/', title: 'New title' },
    [two]: { url: 'https://mine.example/', title: 'Renamed in catalog' },
  }
  const listener = vi.fn()
  const stop = store.subscribe(listener)
  store.syncWorks(id => catalog[id])
  // A fresh start before the catalog arrives reads what was stored.
  expect(createHomeStore().get().items).toMatchObject([
    { url: 'https://same.example/', title: 'New title' },
    { url: 'https://mine.example/', title: 'My name', customTitle: true },
  ])
  store.syncWorks(id => catalog[id])
  store.syncWorks(id => id === one ? { url: 'https://same.example/', title: '  ' } : undefined)
  expect(titles(store)).toEqual(['New title', 'My name'])
  expect(listener).toHaveBeenCalledOnce()
  stop()
})

it('keeps live state when storage cannot be written', () => {
  const fail = () => { throw new DOMException('full', 'QuotaExceededError') }
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: fail })
  const store = createHomeStore()
  const listener = vi.fn()
  const stop = store.subscribe(listener)
  store.add({ url: 'https://a.example/', title: 'A' })
  store.add({ url: 'https://b.example/', title: 'B' })
  expect(titles(store)).toEqual(['A', 'B'])
  expect(listener).toHaveBeenCalledTimes(2)
  stop()
})

it('does not overwrite data written by a newer version', () => {
  const newer = JSON.stringify({ v: 2, items: [], extra: true })
  localStorage.setItem(KEY, newer)
  const store = createHomeStore()
  store.add({ url: 'https://a.example/', title: 'A' })
  expect(titles(store)).toEqual(['A'])
  expect(localStorage.getItem(KEY)).toBe(newer)
})

it('notifies subscribers about changes from another tab', () => {
  const store = createHomeStore()
  const listener = vi.fn()
  const stop = store.subscribe(listener)
  localStorage.setItem(KEY, JSON.stringify({ v: 1, items: [item('a', 'https://a.example/')], settings: {} }))
  window.dispatchEvent(new StorageEvent('storage', { key: KEY }))
  expect(listener).toHaveBeenCalledOnce()
  expect(titles(store)).toEqual(['a'])
  stop()
})

it('asks for persistent storage once, after the first addition', () => {
  const persist = vi.fn(() => Promise.reject(new Error('denied')))
  vi.stubGlobal('navigator', { storage: { persist } })
  const store = createHomeStore()
  expect(persist).not.toHaveBeenCalled()
  store.add({ url: 'https://a.example/', title: 'A' })
  store.add({ url: 'https://b.example/', title: 'B' })
  expect(persist).toHaveBeenCalledOnce()
})

it('migrates flat v1 data in place and recovers orphaned items without duplicating them', () => {
  const items = [item('a', 'https://a.example/'), item('b', 'https://b.example/')]
  localStorage.setItem(KEY, JSON.stringify({ v: 1, items, settings: { accentColor: '#123456' } }))
  const store = createHomeStore()
  expect(store.get()).toMatchObject({ items, folders: [], settings: { accentColor: '#123456' } })
  expect(store.createFolder(' ')).toBeUndefined()
  const folder = store.createFolder(' Work ')!
  store.moveToFolder('a', folder.id)
  store.moveToFolder('b', 'missing')
  expect(createHomeStore().get()).toMatchObject({
    folders: [{ id: folder.id, title: 'Work' }], items: [items[1], { ...items[0], folderId: folder.id }],
  })
  expect(parseHomeState({ v: 1, folders: [null, folder, folder, { id: 'bad', title: '' }],
    items: [{ ...items[0], folderId: 'bad' }] })).toMatchObject({ folders: [folder], items: [items[0]] })
})

it('orders folders and their contents independently and preserves shortcuts on deletion', () => {
  const store = createHomeStore()
  const work = store.createFolder('Work')!
  const play = store.createFolder('Play')!
  store.moveFolder(play.id, 0)
  store.renameFolder(play.id, 'Games')
  const [a, b] = ['a', 'b', 'c'].map(title => store.add({ url: `https://${title}.example/`, title })!)
  store.moveToFolder(a.id, work.id)
  store.moveToFolder(b.id, work.id)
  store.move(b.id, 0)
  expect(titles(createHomeStore())).toEqual(['c', 'b', 'a'])
  expect(store.get().folders.map(folder => folder.title)).toEqual(['Games', 'Work'])
  store.moveToFolder(b.id)
  store.removeFolder(work.id)
  const restored = createHomeStore().get()
  expect(restored.folders.map(folder => folder.title)).toEqual(['Games'])
  expect(restored.items).toHaveLength(3)
  expect(restored.items.every(entry => !entry.folderId)).toBe(true)
})

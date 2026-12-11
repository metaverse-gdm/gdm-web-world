import { expect, it } from 'vitest'
import { defaultHomeSettings } from './homeStore'
import type { HomeState } from './homeStore'
import { exportHome, MAX_IMPORT_BYTES, mergeImport, parseImport, previewImport } from './homeTransfer'
import type { ImportData } from './homeTransfer'

const sites = [
  { id: 's-3', url: 'https://tik-choco.github.io/tc-chat/', title: 'Chat', hostname: 'tik-choco.github.io', addedAt: 3000 },
  { id: 's-1', url: 'https://example.com/', title: 'Example', hostname: 'example.com', addedAt: 1000 },
  { id: 's-2', url: 'https://booth.pm/ja/items/1764954', title: 'ユーナ', hostname: 'booth.pm', addedAt: 2000 },
]
const snapshot = {
  version: 1, roomId: 'room', updatedAt: 5000, sites,
  settings: { theme: 'dark', backgroundUrl: 'mist:bafybeigdyr', tileStyle: 'frosted', accentColor: '#336699' },
}
const empty = (): HomeState => ({ items: [], settings: defaultHomeSettings() })

function data(value: unknown): ImportData {
  const result = parseImport(typeof value === 'string' ? value : JSON.stringify(value))
  if ('error' in result) throw new Error(result.error)
  return result.data
}

it('imports a TC Home snapshot in its order, keeping IDs and a mist background', () => {
  const next = mergeImport(empty(), data(snapshot), 'replace')
  expect(next.items.map(item => item.id)).toEqual(['s-3', 's-1', 's-2'])
  expect(next.items.map(item => item.title)).toEqual(['Chat', 'Example', 'ユーナ'])
  expect(next.settings).toEqual({ backgroundUrl: 'mist:bafybeigdyr', tileStyle: 'frosted', accentColor: '#336699' })
})

it('accepts a bare sites array and a localStorage dump with legacy darkMode settings', () => {
  expect(data(sites).items.map(item => item.id)).toEqual(['s-3', 's-1', 's-2'])
  const settings = { darkMode: true, backgroundUrl: 'https://example.com/bg.png', tileStyle: 'standard', accentColor: '' }
  for (const dump of [
    { 'tc-home-sites': JSON.stringify(sites), 'tc-home-settings': JSON.stringify(settings) },
    { 'tc-home-sites': sites, 'tc-home-settings': settings },
  ]) {
    const parsed = data(dump)
    expect(parsed.items).toHaveLength(3)
    expect(parsed.settings).toEqual({ backgroundUrl: 'https://example.com/bg.png', tileStyle: 'standard', accentColor: '' })
  }
})

it('skips invalid and repeated entries and repairs IDs', () => {
  const parsed = data([
    sites[1],
    { id: 'x', url: 'javascript:alert(1)', title: 'bad' },
    { id: 'y', title: 'no address' },
    'nonsense',
    { ...sites[1], id: 'z', url: 'http://EXAMPLE.com' },
    { id: 's-1', url: 'https://other.example/' },
  ])
  expect(parsed.invalid).toBe(3)
  expect(parsed.repeated).toBe(1)
  expect(parsed.items.map(item => item.title)).toEqual(['Example', 'other'])
  expect(parsed.items[1].id).not.toBe('s-1')
  expect(parsed.items[1].hostname).toBe('other.example')
})

it('rejects oversized and unknown input', () => {
  expect(parseImport(' '.repeat(MAX_IMPORT_BYTES + 1))).toEqual({ error: 'tooLarge' })
  expect(parseImport('あ'.repeat(MAX_IMPORT_BYTES / 2))).toEqual({ error: 'tooLarge' })
  for (const input of ['', 'not json', '{}', '"text"', '{"version":2,"sites":[]}']) {
    expect(parseImport(input), input).toEqual({ error: 'invalid' })
  }
})

it('previews duplicates, then merges after my order or replaces with the imported one', () => {
  const mine: HomeState = {
    items: [
      { id: 's-3', url: 'https://mine.example/', title: 'Mine', hostname: 'mine.example', addedAt: 1 },
      { id: 'm-2', url: 'https://example.com', title: 'My example', hostname: 'example.com', addedAt: 2, workId: '190b17ef-7ad2-43e4-b374-351e89cc5c44' },
    ],
    settings: { backgroundUrl: 'https://example.com/mine.png', tileStyle: 'standard', accentColor: '#000000' },
  }
  const parsed = data(snapshot)
  expect(previewImport(mine, parsed, new Set())).toEqual({ added: 2, duplicates: 1, invalid: 0, removed: 1, background: true, favorites: 0 })

  const merged = mergeImport(mine, parsed, 'merge')
  expect(merged.items.map(item => item.title)).toEqual(['Mine', 'My example', 'Chat', 'ユーナ'])
  // The imported ID s-3 is already taken here.
  expect(new Set(merged.items.map(item => item.id)).size).toBe(4)

  const replaced = mergeImport(mine, parsed, 'replace')
  expect(replaced.items.map(item => item.title)).toEqual(['Chat', 'Example', 'ユーナ'])
  expect(replaced.items[1].workId).toBe('190b17ef-7ad2-43e4-b374-351e89cc5c44')
})

it('never clears an existing background or accent with empty imported values', () => {
  const mine: HomeState = { items: [], settings: { backgroundUrl: 'https://example.com/a.png', tileStyle: 'frosted', accentColor: '#abcdef' } }
  const next = mergeImport(mine, data({ version: 1, sites: [], settings: { backgroundUrl: '', accentColor: '' } }), 'merge')
  expect(next.settings).toEqual(mine.settings)
})

it('round-trips an export', () => {
  const state = mergeImport(empty(), data(snapshot), 'replace')
  state.items[0] = { ...state.items[0], workId: '190b17ef-7ad2-43e4-b374-351e89cc5c44', customTitle: true }
  const favorites = ['190b17ef-7ad2-43e4-b374-351e89cc5c44', 'url:example.com']
  const text = exportHome(state, favorites, 1234)
  expect(JSON.parse(text)).toMatchObject({ format: 'gdm-world-home', v: 1, exportedAt: 1234 })
  const parsed = data(text)
  expect(parsed.favorites).toEqual(favorites)
  expect(mergeImport(empty(), parsed, 'replace')).toEqual(state)
})

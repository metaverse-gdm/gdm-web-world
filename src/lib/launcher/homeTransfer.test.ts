import { expect, it } from 'vitest'
import { defaultHomeSettings, MAX_BACKGROUND } from './homeStore'
import type { HomeState } from './homeStore'
import { exportHome, MAX_IMPORT_BYTES, mergeImport, parseImport, previewImport } from './homeTransfer'
import type { ImportData } from './homeTransfer'
import { MAX_HOME_URL } from './workId'

const sites = [
  { id: 's-3', url: 'https://tik-choco.github.io/tc-chat/', title: 'Chat', hostname: 'tik-choco.github.io', addedAt: 3000 },
  { id: 's-1', url: 'https://example.com/', title: 'Example', hostname: 'example.com', addedAt: 1000 },
  { id: 's-2', url: 'https://booth.pm/ja/items/1764954', title: 'ユーナ', hostname: 'booth.pm', addedAt: 2000 },
]
const snapshot = {
  version: 1, roomId: 'room', updatedAt: 5000, sites,
  settings: { theme: 'dark', backgroundUrl: 'mist:bafybeigdyr', tileStyle: 'frosted', accentColor: '#336699' },
}
const empty = (): HomeState => ({ folders: [], items: [], settings: defaultHomeSettings() })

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
  const mine: HomeState = { folders: [],
    items: [
      { id: 's-3', url: 'https://mine.example/', title: 'Mine', hostname: 'mine.example', addedAt: 1 },
      { id: 'm-2', url: 'https://example.com', title: 'My example', hostname: 'example.com', addedAt: 2, workId: '190b17ef-7ad2-43e4-b374-351e89cc5c44' },
    ],
    settings: { backgroundUrl: 'https://example.com/mine.png', tileStyle: 'standard', accentColor: '#000000' },
  }
  const parsed = data(snapshot)
  // The snapshot's mist background cannot be shown, so the one shown here stays.
  expect(previewImport(mine, parsed, new Set())).toEqual({ added: 2, duplicates: 1, invalid: 0, removed: 1, background: false, favorites: 0 })

  const merged = mergeImport(mine, parsed, 'merge')
  expect(merged.items.map(item => item.title)).toEqual(['Mine', 'My example', 'Chat', 'ユーナ'])
  // The imported ID s-3 is already taken here.
  expect(new Set(merged.items.map(item => item.id)).size).toBe(4)

  const replaced = mergeImport(mine, parsed, 'replace')
  expect(replaced.items.map(item => item.title)).toEqual(['Chat', 'Example', 'ユーナ'])
  expect(replaced.items[1].workId).toBe('190b17ef-7ad2-43e4-b374-351e89cc5c44')
})

it('never clears an existing background or accent with empty imported values', () => {
  const mine: HomeState = { folders: [], items: [], settings: { backgroundUrl: 'https://example.com/a.png', tileStyle: 'frosted', accentColor: '#abcdef' } }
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

it('reads back its own export of a full background and many long addresses', () => {
  const items = Array.from({ length: 300 }, (_, index) => {
    const base = `https://long-${index}.example/?q=`
    return { id: `i-${index}`, url: base + 'x'.repeat(MAX_HOME_URL - base.length), title: '長'.repeat(100), hostname: `long-${index}.example`, addedAt: index + 1 }
  })
  const prefix = 'data:image/png;base64,'
  const state: HomeState = { folders: [], items, settings: { ...defaultHomeSettings(), backgroundUrl: prefix + 'A'.repeat(MAX_BACKGROUND - prefix.length) } }
  const text = exportHome(state, [])
  expect(new TextEncoder().encode(text).length).toBeGreaterThan(1_000_000)
  expect(mergeImport(empty(), data(text), 'replace')).toEqual(state)
})

it('reads back an export of as much text as localStorage can hold', () => {
  const quota = 5 * 1024 * 1024
  const size = (state: HomeState) => JSON.stringify({ v: 1, ...state }).length
  // Wide titles cost the most bytes; tiny entries cost the most indentation.
  for (const title of ['長'.repeat(100), 'a']) {
    const make = (index: number) => ({ id: `${index}`, url: `http://${index}.a/`, title, hostname: `${index}.a`, addedAt: 1 })
    const count = Math.floor(quota / (JSON.stringify(make(99_999)).length + 1))
    const state: HomeState = { folders: [], items: Array.from({ length: count }, (_, index) => make(index)), settings: defaultHomeSettings() }
    expect(size(state)).toBeGreaterThan(quota * 0.9)
    expect(new TextEncoder().encode(exportHome(state, [])).length).toBeLessThanOrEqual(MAX_IMPORT_BYTES)
  }
})

it('keeps both of two TC Home sites that differ only in port, fragment or path case', () => {
  for (const [a, b] of [
    ['https://a.example/', 'https://a.example:8080/'],
    ['https://a.example/#/app1', 'https://a.example/#/app2'],
    ['https://a.example/Docs', 'https://a.example/docs'],
  ]) {
    const parsed = data([{ id: 'a', url: a, title: 'A' }, { id: 'b', url: b, title: 'B' }])
    expect(parsed.items.map(item => item.url)).toEqual([a, b])
    const first = mergeImport(empty(), data([{ id: 'a', url: a }]), 'merge')
    expect(previewImport(first, parsed, new Set())).toMatchObject({ added: 1, duplicates: 1 })
    expect(mergeImport(first, parsed, 'merge').items.map(item => item.url)).toEqual([a, b])
  }
})

// TC Home's official export file (develop 08c7a21, docs/home-export.md).
const exported = [
  ['c', 'https://c.example/'], ['a', 'https://a.example/path/'], ['b', 'http://b.example/?q=1'],
].map(([id, url]) => ({ id, url, title: id, hostname: new URL(url).hostname, addedAt: 1 }))
const exportedSettings = { theme: 'dark', backgroundUrl: 'https://img.example/bg.jpg', tileStyle: 'frosted', accentColor: '#2563eb' }
const tcFile = (overrides: Record<string, unknown> = {}) => JSON.stringify(
  { format: 'tc-home-export', version: 1, exportedAt: 5, sites: exported, settings: exportedSettings, ...overrides }, null, 2)

it('imports a TC Home export file directly, with or without a byte-order mark', () => {
  for (const text of [tcFile(), String.fromCharCode(0xfeff) + tcFile()]) {
    const parsed = data(text)
    expect(parsed.items).toEqual(exported)
    expect(parsed).toMatchObject({ theme: 'dark', fromTcHome: true, mistBackground: false, favorites: [] })
    expect(mergeImport(empty(), parsed, 'merge')).toEqual({
      folders: [], items: exported, settings: { backgroundUrl: 'https://img.example/bg.jpg', tileStyle: 'frosted', accentColor: '#2563eb' },
    })
  }
})

it('reads the TC Home theme, including the legacy darkMode flag', () => {
  const theme = (settings: Record<string, unknown>) => data(tcFile({ settings })).theme
  expect(theme({ theme: 'light' })).toBe('light')
  expect(theme({ theme: 'auto' })).toBe('auto')
  expect(theme({ darkMode: true })).toBe('dark')
  expect(theme({ darkMode: false })).toBe('light')
  expect(theme({ theme: 'neon' })).toBe('auto')
  expect(theme({})).toBe('auto')
  expect(data(exported).theme).toBeUndefined()
  expect(data({ format: 'gdm-world-home', v: 1, items: [], settings: exportedSettings }).theme).toBeUndefined()
})

it('flags a mist background, keeping a shown one and storing it when there is none', () => {
  const parsed = data(tcFile({ settings: { ...exportedSettings, backgroundUrl: 'mist:bafyabc' } }))
  expect(parsed.mistBackground).toBe(true)
  const shown: HomeState = { folders: [], items: [], settings: { ...defaultHomeSettings(), backgroundUrl: 'https://example.com/mine.png' } }
  expect(mergeImport(shown, parsed, 'replace').settings.backgroundUrl).toBe('https://example.com/mine.png')
  expect(mergeImport(empty(), parsed, 'merge').settings.backgroundUrl).toBe('mist:bafyabc')
})

it('rejects broken or newer export files and unknown formats', () => {
  expect(parseImport(tcFile({ version: 2 }))).toEqual({ error: 'unsupportedVersion' })
  expect(parseImport(JSON.stringify({ format: 'gdm-world-home', v: 2, items: [] }))).toEqual({ error: 'unsupportedVersion' })
  for (const text of [
    tcFile({ settings: undefined }), tcFile({ sites: undefined }),
    tcFile({ sites: [{ id: 'x', url: 'ftp://example.com/' }] }),
    JSON.stringify({ format: 'other', version: 1, sites: [], settings: {} }),
  ]) expect(parseImport(text), text).toEqual({ error: 'invalid' })
  expect(data(tcFile({ sites: [] })).items).toEqual([])
})

it('ignores unknown fields and drops unusable or repeated sites of an export file', () => {
  const parsed = data(tcFile({ extra: true, sites: [
    { ...exported[0], workId: '190b17ef-7ad2-43e4-b374-351e89cc5c44', customTitle: true, extra: 1 },
    { ...exported[1], id: 'c' },
    { id: 'x', url: 'javascript:alert(1)' },
    { ...exported[0], id: 'again' },
  ] }))
  expect(parsed.items).toHaveLength(2)
  expect(parsed.items[0]).toEqual(exported[0])
  expect(parsed.items[1].id).not.toBe('c')
  expect(parsed).toMatchObject({ repeated: 1, invalid: 1 })
})

it('round-trips folders, remaps collisions on merge, and accepts pre-folder exports', () => {
  const original = { ...empty(), items: [{ ...sites[0], folderId: 'f' }], folders: [{ id: 'f', title: 'New' }] }
  const incoming = data(exportHome(original, []))
  expect(mergeImport(empty(), incoming, 'replace')).toEqual(original)
  const mine = { ...empty(), folders: [{ id: 'f', title: 'Mine' }] }
  const merged = mergeImport(mine, incoming, 'merge')
  expect(merged.folders.map(folder => folder.title)).toEqual(['Mine', 'New'])
  expect(merged.items[0].folderId).toBe(merged.folders[1].id)
  expect(merged.items[0].folderId).not.toBe('f')
  expect(mergeImport(merged, incoming, 'merge')).toEqual(merged)
  const old = data({ format: 'gdm-world-home', v: 1, items: sites })
  expect(mergeImport(mine, old, 'replace')).toEqual({ ...empty(), items: sites })
  expect(mergeImport(mine, old, 'merge').folders).toEqual(mine.folders)
})

import { expect, it } from 'vitest'
import { explicitProjectKind, projectKind } from './projectKind'

it('prefers explicit categories, then playable links, then tag groups', () => {
  expect(projectKind({ kind: 'art', gameUrl: 'https://example.com/game', tags: ['app'] })).toBe('art')
  expect(projectKind({ gameUrl: 'https://example.com/game', tags: ['app'] })).toBe('game')
  expect(projectKind({ tags: ['game', 'ART', 'tool'] })).toBe('tool')
  expect(projectKind({ tags: ['game', 'art'] })).toBe('art')
  expect(projectKind({ kind: 'future', tags: ['game'] })).toBe('game')
  expect(explicitProjectKind({ kind: 'future' })).toBeUndefined()
  expect(projectKind({ tags: ['gameplay', 'other'] })).toBeUndefined()
})

it.each([
  ['TOOL', 'tool'], ['ツール', 'tool'], ['App', 'tool'], ['アプリ', 'tool'], ['LIBRARY', 'tool'], ['ライブラリ', 'tool'], ['工具', 'tool'],
  ['Illustration', 'art'], ['イラスト', 'art'], ['ART', 'art'], ['アート', 'art'], ['MUSIC', 'art'], ['音楽', 'art'],
  ['Novel', 'art'], ['小説', 'art'], ['插画', 'art'], ['音乐', 'art'],
  ['GAME', 'game'], ['ゲーム', 'game'], ['游戏', 'game'],
])('infers %s as %s', (tag, expected) => {
  expect(projectKind({ tags: [tag] })).toBe(expected)
})

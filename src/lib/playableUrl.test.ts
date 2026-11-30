import { expect, it } from 'vitest'
import { isPlayableUrl } from './playableUrl'

it.each([
  ['https://example.com/game', true],
  ['HTTPS://example.com/game', true],
  ['http://example.com/game', true],
  ['http://abcdefghijklmnopqrstuvwxyz234567.localhost:8080/', false],
  ['javascript:alert(1)', false],
  ['https://user:password@example.com/', false],
  ['https://', false],
  [undefined, false],
] as const)('recognizes playable URL %s', (url, expected) => {
  expect(isPlayableUrl(url)).toBe(expected)
})

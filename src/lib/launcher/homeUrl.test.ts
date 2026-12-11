import { expect, it } from 'vitest'
import { legacyUrlKey, normalizeUrlKey } from './homeUrl'
import { urlWorkId, workIdMatchesUrl } from './workId'

it.each([
  ['https://a.example/', 'http://a.example'],
  ['https://A.Example/x', 'https://a.example/x'],
  ['https://a.example:443/', 'https://a.example/'],
  ['https://a.example/app/', 'https://a.example/app'],
  ['https://a.example/app/#/x', 'https://a.example/app#/x'],
  ['https://a.example/#', 'https://a.example'],
])('treats %s and %s as one shortcut', (a, b) => {
  expect(normalizeUrlKey(a)).toBe(normalizeUrlKey(b))
})

it.each([
  ['https://a.example:8080/', 'https://a.example/'],
  ['https://a.example/#/app1', 'https://a.example/#/app2'],
  ['https://a.example/#/App', 'https://a.example/#/app'],
  ['https://a.example/Docs', 'https://a.example/docs'],
  ['https://a.example/?q=A', 'https://a.example/?q=a'],
])('keeps %s apart from %s', (a, b) => {
  expect(normalizeUrlKey(a)).not.toBe(normalizeUrlKey(b))
})

it('keeps the case of unparseable input', () => {
  expect(normalizeUrlKey('  Example.com/Path/ ')).toBe('Example.com/Path')
})

it('still recognizes work IDs made with the old key', () => {
  const url = 'https://A.example:8080/Docs/?Q=1#/x'
  expect(legacyUrlKey(url)).toBe('a.example/docs?q=1')
  expect(workIdMatchesUrl('url:a.example/docs?q=1', url)).toBe(true)
  expect(workIdMatchesUrl(urlWorkId(url), url)).toBe(true)
  expect(workIdMatchesUrl('url:a.example/other', url)).toBe(false)
})

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getInitialLanguage, languages, messages, persistLanguage } from './i18n'

const languageKey = 'gdm-world:language'

beforeEach(() => {
  localStorage.removeItem(languageKey)
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.removeItem(languageKey)
  document.documentElement.lang = 'ja'
})

it.each([
  { preferences: ['fr-FR', 'zh-CN', 'en-US'], expected: 'zh' },
  { preferences: ['ZH-Hant-TW', 'ja-JP'], expected: 'zh' },
  { preferences: ['en-GB', 'zh'], expected: 'en' },
  { preferences: ['ja-JP', 'en'], expected: 'ja' },
  { preferences: ['fr-FR', 'de'], expected: 'ja' },
  { preferences: [], expected: 'ja' },
])('detects $expected from $preferences', ({ preferences, expected }) => {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(preferences)
  expect(getInitialLanguage()).toBe(expected)
})

it('prefers a saved supported language and applies the Chinese document tag', () => {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US'])
  localStorage.setItem(languageKey, 'fr')
  expect(getInitialLanguage()).toBe('en')

  persistLanguage('zh')
  expect(document.documentElement.lang).toBe('zh-Hans')
  expect(localStorage.getItem(languageKey)).toBe('zh')
  expect(getInitialLanguage()).toBe('zh')
})

function messagePlaceholders(value: unknown, path: string): string[] {
  const message = typeof value === 'function'
    ? Reflect.apply(value, undefined, Array.from({ length: value.length }, (_, index) => `{arg${index}}`))
    : value

  expect(typeof message, path).toBe('string')
  expect(message.trim(), path).not.toBe('')
  return (message.match(/\{\w+\}/g) ?? []).sort()
}

function expectMessageParity(reference: unknown, translation: unknown, path: string) {
  if (reference !== null && typeof reference === 'object') {
    expect(translation, path).toBeTypeOf('object')
    expect(translation, path).not.toBeNull()
    const entries = translation as Record<string, unknown>
    expect(Object.keys(entries).sort(), path).toEqual(Object.keys(reference).sort())
    for (const [key, value] of Object.entries(reference)) {
      expectMessageParity(value, entries[key], `${path}.${key}`)
    }
    return
  }

  expect(typeof translation, path).toBe(typeof reference)
  expect(messagePlaceholders(translation, path), path).toEqual(messagePlaceholders(reference, path))
}

it.each(languages)('keeps %s translations complete and preserves placeholders', language => {
  expectMessageParity(messages.ja, messages[language], language)
})

it('keeps selected message copy aligned across all three languages', () => {
  expect([messages.ja, messages.en, messages.zh].map(t => t.highlightsPlaceholder)).toEqual([
    '1行に1つ（最大8行）', 'One per line (up to 8)', '每行一条（最多 8 条）',
  ])
  expect([messages.ja, messages.en, messages.zh].map(t => [t.reviews, t.reviewText, t.postReview])).toEqual([
    ['メッセージ', 'ひとことメッセージ', '送信'],
    ['Messages', 'Leave a message', 'Send'],
    ['留言', '留个言', '发送'],
  ])
})

it.each(languages)('provides DID and catalog sync help in %s', language => {
  const t = messages[language]
  for (const key of ['didHelp', 'didHint', 'approveDidHint', 'catalogSyncHelp', 'catalogSyncHint'] as const) {
    expect(t[key]?.trim(), key).toBeTruthy()
  }
})

it.each(languages)('provides distinct work lookup and recovery messages in %s', language => {
  const { findingProject, missingProject, exploreWorks, plaza } = messages[language]
  expect(new Set([findingProject, missingProject, exploreWorks, plaza.back]).size).toBe(4)
})

it.each(languages)('keeps the art filter on the category name and off the Works label in %s', language => {
  const { garden, projectKind } = messages[language]
  expect(garden.art).toBe(projectKind.art)
  expect(projectKind.art).not.toBe(garden.nav.works)
})

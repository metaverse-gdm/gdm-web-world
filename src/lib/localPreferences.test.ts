import { expect, it } from 'vitest'
import { PROJECT_ID } from '../test/fixtures'
import { createLocalPreferences, emptyDraft } from './localPreferences'
import { LIMITS } from './wires'

it('defaults MCP to off and persists both choices without losing other local settings', () => {
  localStorage.clear()
  const first = createLocalPreferences()
  expect(first.get().mcpEnabled?.value ?? false).toBe(false)
  first.setName('Author')
  first.setDraft('new', { ...emptyDraft(), title: 'Draft' })
  first.setMcpEnabled(true)
  const second = createLocalPreferences()
  expect(second.get().mcpEnabled?.value).toBe(true)
  second.setMcpEnabled(false)
  first.setTheme('dark')
  expect(createLocalPreferences().get()).toMatchObject({
    mcpEnabled: { value: false }, displayName: { value: 'Author' }, theme: { value: 'dark' },
    drafts: { new: { value: { title: 'Draft' } } },
  })
})

it('persists both connection status choices without overwriting existing preferences', () => {
  localStorage.clear()
  const first = createLocalPreferences()
  expect(first.get().showConnectionStatus?.value ?? false).toBe(false)
  first.setName('Author')
  first.setDraft('new', { ...emptyDraft(), title: 'Draft' })
  first.setShowConnectionStatus(true)
  const second = createLocalPreferences()
  expect(second.get().showConnectionStatus?.value).toBe(true)
  second.setShowConnectionStatus(false)
  first.setTheme('dark')
  const saved = createLocalPreferences().get()
  expect(saved.showConnectionStatus?.value).toBe(false)
  expect(saved.displayName?.value).toBe('Author')
  expect(saved.drafts.new.value?.title).toBe('Draft')
  expect(saved.theme?.value).toBe('dark')
})

it('keeps preferences and drafts deleted in another browser tab across reloads', () => {
  localStorage.clear()
  const first = createLocalPreferences()
  first.setDraft('new', { ...emptyDraft(), title: 'Unpublished' })
  const second = createLocalPreferences()
  expect(second.get().drafts.new.value?.title).toBe('Unpublished')
  second.setDraft('new', null)
  second.setTheme('dark')
  first.setName('制作チーム')

  const saved = createLocalPreferences().get()
  expect(saved.displayName?.value).toBe('制作チーム')
  expect(saved.theme?.value).toBe('dark')
  expect(saved.drafts.new.value).toBeNull()
})

it('loads legacy drafts alongside translated drafts and other preferences', () => {
  const legacy = { ...emptyDraft(), title: 'Old draft', tags: 'Game, Tool' }
  localStorage.setItem('gdm-world:preferences:v1', JSON.stringify({
    v: 1, theme: { at: 1, value: 'light' }, displayName: { at: 1, value: 'Author' },
    drafts: { new: { at: 1, value: legacy } },
  }))
  const preferences = createLocalPreferences()
  const translated = {
    ...emptyDraft(), lang: 'ja' as const, thumbnailUrl: 'https://',
    translations: { en: { title: '', summary: 'Partially written', description: '' } },
  }
  preferences.setDraft(PROJECT_ID, translated)
  preferences.setDraft('new', { ...legacy, lang: 'en', translations: { en: translated.translations.en } })
  const saved = createLocalPreferences().get()
  expect(saved.drafts.new.value).toEqual(legacy)
  expect(saved.drafts[PROJECT_ID].value).toEqual(translated)
  expect(saved.theme?.value).toBe('light')
  expect(saved.displayName?.value).toBe('Author')
})

it('persists custom and legacy recruitment roles and rejects invalid draft updates', () => {
  localStorage.clear()
  const preferences = createLocalPreferences()
  const draft = { ...emptyDraft(), recruitment: { enabled: false, roles: ['programmer', 'other', 'Animator'], description: '' } }
  preferences.setDraft('new', draft)
  for (const roles of [['Animator', 'animator'], [' '], [' Artist'], ['a'.repeat(LIMITS.recruitmentRole + 1)],
    Array.from({ length: LIMITS.recruitmentRoles + 1 }, (_, i) => `Role ${i}`)]) {
    preferences.setDraft('new', { ...draft, recruitment: { ...draft.recruitment, roles } })
    expect(preferences.get().drafts.new.value).toEqual(draft)
  }
  expect(createLocalPreferences().get().drafts.new.value).toEqual(draft)
})

import { expect, it } from 'vitest'
import { languages, messages } from '../i18n'
import { mergeRecruitmentRoles, normalizeRecruitmentRole, recruitmentPresets } from './recruitmentRoles'
import { LIMITS, recruitmentRoles, validRecruitment } from './wires'

it('normalizes IDs and translated names in all supported languages, regardless of UI language', () => {
  for (const role of recruitmentRoles) {
    expect(normalizeRecruitmentRole(` ${role.toUpperCase()} `)).toBe(role)
    for (const language of languages) {
      expect(normalizeRecruitmentRole(` ${messages[language].recruitment.roleNames[role].toUpperCase()} `)).toBe(role)
    }
  }
  expect(recruitmentPresets).not.toContain('other')
  expect(normalizeRecruitmentRole('  Character Artist  ')).toBe('Character Artist')
})

it('keeps the first spelling, deduplicates normalized roles and splits comma-separated inputs', () => {
  expect(mergeRecruitmentRoles(['programmer', 'Artist'], 'プログラマー,Programmer、programmer, artist, Writer, 照明, ,')).toEqual([
    'programmer', 'Artist', 'writer', '照明',
  ])
})

it('limits pasted roles and avoids splitting surrogate pairs at the length limit', () => {
  const result = mergeRecruitmentRoles([], ['a'.repeat(LIMITS.recruitmentRole - 1) + '🎨',
    'b'.repeat(LIMITS.recruitmentRole + 1), ...Array.from({ length: LIMITS.recruitmentRoles }, (_, i) => `Role ${i}`)].join(','))
  expect(result).toHaveLength(LIMITS.recruitmentRoles)
  expect(result[0]).toBe('a'.repeat(LIMITS.recruitmentRole - 1))
  expect(result[1]).toBe('b'.repeat(LIMITS.recruitmentRole))
  expect(validRecruitment({ roles: result, description: '' })).toBe(true)
})

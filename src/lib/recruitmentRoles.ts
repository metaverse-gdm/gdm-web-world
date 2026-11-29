import { languages, messages } from '../i18n'
import { LIMITS, recruitmentRoles } from './wires'
import type { RecruitmentRole } from './wires'

// Keep translating the legacy "other" ID, but offer specific roles instead.
export const recruitmentPresets = recruitmentRoles.filter(role => role !== 'other')

export function recruitmentRoleLabel(role: string, names: Record<RecruitmentRole, string>): string {
  const preset = recruitmentRoles.find(id => id === role)
  return preset ? names[preset] : role
}

export function normalizeRecruitmentRole(input: string): string {
  const trimmed = input.trim()
  const key = trimmed.toLowerCase()
  return recruitmentRoles.find(role => role === key || languages.some(language =>
    messages[language].recruitment.roleNames[role].toLowerCase() === key)) ?? trimmed
}

export function mergeRecruitmentRoles(roles: readonly string[], input: string): string[] {
  const result = [...roles]
  const seen = new Set(roles.map(role => role.toLowerCase()))
  for (const text of input.split(/[,、]/)) {
    if (result.length >= LIMITS.recruitmentRoles) break
    const role = normalizeRecruitmentRole(text).slice(0, LIMITS.recruitmentRole)
      .replace(/[\uD800-\uDBFF]$/u, '').trimEnd()
    const key = role.toLowerCase()
    if (!role || seen.has(key)) continue
    result.push(role)
    seen.add(key)
  }
  return result
}

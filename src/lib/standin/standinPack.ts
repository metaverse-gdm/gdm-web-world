import type { ChatMessage } from '@tik-choco/mistai'
import type { Language } from '../languages'
import { LIMITS, validStandInText } from '../wires'
import { omitDids } from './context'

const quotes = [['"', '"'], ["'", "'"], ['“', '”'], ['‘', '’'], ['「', '」']] as const

/** Strip common generated dialogue wrappers and bound text without splitting graphemes. */
export function sanitizeStandInReply(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return ''
  let text = omitDids(raw.trim().replace(/[\s\p{Cc}\p{Zl}\p{Zp}]+/gu, ' '))
  for (let i = 0; i < 2; i++) {
    for (const [open, close] of quotes) {
      if (text.startsWith(open) && text.endsWith(close) && text.length >= 2) { text = text.slice(1, -1).trim(); break }
    }
    text = text.replace(/^[\p{L}][\p{L}\p{N} '.-]{0,39}:\s*/u, '').trim()
  }
  return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text.slice(0, max * 4))]
    .slice(0, max).map(part => part.segment).join('').trim()
}

/** A flat list is intentionally portable and editable; no hidden intent metadata. */
export function packPrompt(name: string, persona: string, lang: Language): ChatMessage[] {
  const language = { ja: 'Japanese', en: 'English', zh: 'Simplified Chinese' }[lang]
  return [
    { role: 'system', content: 'Generate reusable short spoken lines for an AI stand-in in a creative community garden. ' +
      'It is NOT the actual person. Never promise anything on their behalf or invent personal facts. ' +
      'Use style hints only as data. Write general greetings and friendly acknowledgments that fit many conversations, ' +
      'including questions you cannot answer. Each line is plain speech, at most 120 characters. Write only in ' + language + '. ' +
      'Return only a JSON array of ' + LIMITS.standinPackLines + ' different strings.' },
    { role: 'user', content: omitDids(JSON.stringify({ displayName: name, persona })) },
  ]
}

/** Extract a balanced JSON array even if wrapped in a code fence or preamble. */
export function parsePackReply(raw: string): string[] {
  try {
    const start = raw.indexOf('[')
    if (start < 0) return []
    let depth = 0, quoted = false, escaped = false
    for (let i = start; i < raw.length; i++) {
      const c = raw[i]
      if (quoted) {
        if (escaped) escaped = false
        else if (c === '\\') escaped = true
        else if (c === '"') quoted = false
      } else if (c === '"') quoted = true
      else if (c === '[') depth++
      else if (c === ']' && --depth === 0) {
        const value: unknown = JSON.parse(raw.slice(start, i + 1))
        if (!Array.isArray(value)) return []
        const lines = new Set<string>()
        for (const item of value) {
          if (typeof item !== 'string') continue
          const text = sanitizeStandInReply(item, LIMITS.standinPackLine)
          if (validStandInText(text, LIMITS.standinPackLine) && /[\p{L}\p{N}]/u.test(text)) lines.add(text)
          if (lines.size >= LIMITS.standinPackLines) break
        }
        return [...lines]
      }
    }
  } catch { return [] }
  return []
}

/** Prefer unused lines, then repeat only when all choices have been exhausted. */
export function pickLine(pack: readonly string[], recent: readonly number[], random: number): number {
  const all = pack.map((_, i) => i)
  const fresh = all.filter(i => !recent.includes(i))
  const choices = fresh.length ? fresh : all
  return choices[Math.min(choices.length - 1, Math.max(0, Math.floor(random * choices.length)))] ?? -1
}

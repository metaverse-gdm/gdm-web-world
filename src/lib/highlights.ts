import type { Language } from './languages'
import { localizedProject } from './localizedProject'
import { parseMarkdown } from './markdown'
import type { MdBlock, MdInline } from './markdown'
import type { ProjectFields } from './wires'
import { graphemeCount } from './wires'

const MAX_SNIPPETS = 8
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

// The app's Markdown parser intentionally doesn't support images or relative
// links. Remove images and unwrap link labels before using its AST.
function markdownSource(text: string) {
  const references = new Set<string>()
  const referenceKey = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase()
  return text.replace(/\r\n?/g, '\n')
    .replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[`~]*[ \t]*$|(?![\s\S]))/gm, '')
    .replace(/(?<!`)(`+)(?!`)[^\n]*?(?<!`)\1(?!`)/g, ' ')
    .replace(/^(?: {4}|\t).*$/gm, '')
    .replace(/^ {0,3}\[([^\]\n]+)\]:[^\n]*$/gm, (_, label: string) => {
      references.add(referenceKey(label))
      return ''
    })
    .replace(/!\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)/g, ' ')
    .replace(/!\[[^\]\n]*\](?:\[[^\]\n]*\])?/g, ' ')
    .replace(/\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, '$1')
    .replace(/\[([^\]\n]+)\](?:\[([^\]\n]*)\])?/g, (match, label: string, ref?: string) =>
      references.has(referenceKey(ref || label)) ? label : match)
    .replace(/<https?:\/\/[^>\s]+>/g, ' ')
    .replace(/^ {0,3}#{4,6} /gm, '### ')
    .replace(/^ {0,3}(#{1,3} |[-*] |\d+\. )/gm, '$1')
    .replace(/^ {0,3}\+ /gm, '- ')
    .replace(/^([^\n]+)\n {0,3}(?:=+|-{2,})[ \t]*$/gm, '# $1')
}

function plainInline(nodes: MdInline[]): string {
  return nodes.map(node => {
    switch (node.type) {
      case 'text': return node.value
      case 'br': return '\n'
      case 'code': case 'autolink': return ' '
      default: return plainInline(node.children)
    }
  }).join('')
}

function* lines(blocks: MdBlock[]): Generator<{ text: string; list: boolean }> {
  for (const block of blocks) {
    switch (block.type) {
      case 'paragraph':
        for (const text of plainInline(block.children).split('\n')) yield { text, list: false }
        break
      case 'heading': {
        // Bare headings are usually navigation/section labels, not copy.
        const text = plainInline(block.children)
        if (/[。！？!?.]$/.test(text)) yield { text, list: false }
        break
      }
      case 'list':
        for (const item of block.items) yield { text: plainInline(item.children), list: true }
        break
      case 'blockquote': yield* lines(block.children); break
    }
  }
}

function clean(text: string) {
  return text.replace(/\s+/g, ' ').trim().replace(/[\s。！？!?.…、,;；:：]+$/u, '')
}

const abbreviation = /(?:\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|a\.m|p\.m)\.|\b(?:[A-Za-z]\.){2,}|\b[A-Z]\.)$/i

function* sentences(line: string): Generator<string> {
  let start = 0
  // Japanese punctuation needs no following space; Latin punctuation does.
  for (const match of line.matchAll(/[。！？]+|[!?.]+(?=\s|$)/g)) {
    const end = match.index + match[0].length
    if (match[0] === '.' && abbreviation.test(line.slice(start, end)) && end < line.length) continue
    yield line.slice(start, end)
    start = end
  }
  yield line.slice(start)
}

function fits(text: string) {
  const length = graphemeCount(text)
  const isCjk = cjk.test(text)
  return length >= (isCjk ? 4 : 6) && length <= (isCjk ? 32 : 40) && /[\p{L}\p{N}]/u.test(text)
}

export function splitHighlights(text: string): string[] {
  return text.split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean)
}

function shorten(text: string) {
  if (fits(text)) return text
  // Prefer intact feature names and natural clause boundaries over cutting
  // words or inventing a summary. Long unbroken sentences are omitted.
  const firstClause = clean(text.split(/\s+[–—-]\s*|[–—、，；;：:]|,\s/)[0])
  return fits(firstClause) ? firstClause : undefined
}

/** Short, verbatim introductions in source order (summary before description). */
export function projectHighlights(fields: ProjectFields, language: Language): string[] {
  const { title, summary, description } = localizedProject(fields, language)
  const normalized = (text: string) => clean(text).normalize('NFC').toLowerCase()
  const seen = new Set([normalized(title)])
  const result: string[] = []
  for (const source of [summary, description]) {
    for (const { text, list } of lines(parseMarkdown(markdownSource(source), { tables: true }))) {
      const line = clean(text)
      const candidates = list && fits(line) ? [line] : sentences(text)
      for (const candidate of candidates) {
        const snippet = shorten(clean(candidate))
        if (!snippet || seen.has(normalized(snippet))) continue
        seen.add(normalized(snippet))
        result.push(snippet)
        if (result.length === MAX_SNIPPETS) return result
      }
    }
  }
  return result
}

/** Author captions are shared between languages and override automatic extraction. */
export function cardHighlights(fields: ProjectFields, language: Language): string[] {
  return fields.highlights?.length ? fields.highlights : projectHighlights(fields, language)
}

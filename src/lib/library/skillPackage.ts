import { LIMITS, validSkillName, validVersion } from '../wires'
import { readZip, writeZip } from './zip'
import type { ZipFile } from './zip'

export const INVALID_SKILL = 'SKILL.md が入った ZIP を選んでください。'
export const LARGE_SKILL = 'Skill の ZIP が大きすぎます。'
export type SkillPackage = { name: string; description: string; version?: string; bytes: Uint8Array }

const unquote = (value: string) => /^(["'])(.*)\1$/.exec(value)?.[2] ?? value

/** Reads only the few plain fields a skill needs; this is not a YAML parser. */
export function readFrontmatter(text: string): Record<string, string> {
  // TextDecoder has already removed a byte order mark.
  const block = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[1]
  const fields: Record<string, string> = {}
  if (!block) return fields
  const lines = block.split(/\r?\n/)
  for (let index = 0; index < lines.length; index++) {
    const match = /^(\s*)([A-Za-z][\w-]*):(?:[ \t]+(.*))?$/.exec(lines[index])
    if (!match) continue
    const [, indent, key, raw = ''] = match
    let value = raw.trim()
    if (/^[>|][+-]?$/.test(value)) {
      const folded: string[] = []
      while (index + 1 < lines.length && (lines[index + 1].trim() === '' || /^\s/.test(lines[index + 1]))) folded.push(lines[++index].trim())
      value = folded.join(raw.trim().startsWith('|') ? '\n' : ' ').trim()
    }
    // `metadata.version` is the usual place for a version, so a nested one counts too.
    if (indent && key !== 'version') continue
    fields[key] ??= unquote(value)
  }
  return fields
}

/** Checks an uploaded ZIP and repacks it as `<name>/…`, dropping everything but the files themselves. */
export async function packSkill(zip: Uint8Array): Promise<SkillPackage> {
  let files: ZipFile[]
  try { files = await readZip(zip) } catch { throw new Error(INVALID_SKILL) }
  files = files.filter(({ path }) => !/(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|\.git)(\/|$)/.test(path))
  const root = files.map(({ path }) => path).filter(path => /^(?:[^/]+\/)?SKILL\.md$/.test(path))
    .sort((a, b) => a.length - b.length)[0]
  if (root === undefined) throw new Error(INVALID_SKILL)
  const prefix = root.slice(0, -'SKILL.md'.length)
  if (files.some(({ path }) => !path.startsWith(prefix))) throw new Error(INVALID_SKILL)
  const manifest = files.find(({ path }) => path === root)!
  const fields = readFrontmatter(new TextDecoder().decode(manifest.bytes))
  if (!validSkillName(fields.name)) throw new Error(INVALID_SKILL)
  const bytes = await writeZip([...files].sort((a, b) => a.path < b.path ? -1 : 1)
    .map(file => ({ path: `${fields.name}/${file.path.slice(prefix.length)}`, bytes: file.bytes })))
  if (bytes.length > LIMITS.skillBytes) throw new Error(LARGE_SKILL)
  return { name: fields.name, description: (fields.description ?? '').slice(0, LIMITS.skillDescription), bytes,
    ...(validVersion(fields.version) ? { version: fields.version } : {}) }
}

export function compareVersions(a: string, b: string) {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2]
}
/** The version written in the skill when it moves forward, otherwise the next patch. */
export function nextVersion(previous: string | undefined, declared: string | undefined) {
  if (!previous) return declared ?? '1.0.0'
  if (declared && compareVersions(declared, previous) > 0) return declared
  const [major, minor, patch] = previous.split('.').map(Number)
  return `${major}.${minor}.${patch + 1}`
}

export const skillFileName = (skill: { name: string; version: string }) => `${skill.name}-${skill.version}.zip`
/** Unpacks the downloaded ZIP. Name and version are validated, so nothing here needs quoting. */
export const skillCommand = (skill: { name: string; version: string }) =>
  `mkdir -p .claude/skills && unzip -o ${skillFileName(skill)} -d .claude/skills`

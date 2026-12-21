import { useMessages } from '../i18n'
import { isAdultWork } from '../lib/adultContent'
import { coverFor } from '../lib/cover'
import type { AiNeed } from '../lib/launcher/appGuide'
import { normalizeUrlKey } from '../lib/launcher/homeUrl'
import registry from '../lib/launcher/tcRegistry.json'
import type { ProjectRecord } from '../lib/wires'
import { Thumbnail } from './Thumbnail'

const palette = ['#9c4f68', '#7a5c9e', '#3f7a8c', '#b0603f', '#5b7f4a', '#a3476f']
// Assign the registry once, independent of filtering, locale, and the viewer's order or custom names.
const appColors = new Map([...registry].sort((a, b) => a.title.localeCompare(b.title, 'en'))
  .map(({ url }, index) => [normalizeUrlKey(url), palette[index % palette.length]]))
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export function iconColor(url: string, projectId?: string) {
  const key = projectId ?? normalizeUrlKey(url)
  const known = appColors.get(key)
  if (known) return known
  let hash = 0
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return palette[hash % palette.length]
}

export function LauncherIcon({ title, url, project, projectId, ai }: {
  title: string; url: string; project?: ProjectRecord; projectId?: string; ai?: AiNeed
}) {
  const t = useMessages()
  const color = iconColor(url, projectId)
  const name = title.replace(/^TC\s+/, '') || title
  const letter = graphemes.segment(name)[Symbol.iterator]().next().value?.segment.toUpperCase()
  // Only use published images. A shortcut must not cause a remote preview of a private address.
  const cover = project && !isAdultWork(project) && coverFor(project)
  return <span class="launcher-icon" style={{ backgroundImage: `linear-gradient(145deg, ${color}cc, ${color})` }}>
    <span class="home-letter" aria-hidden="true">{letter}</span>
    {cover && (cover.cid || cover.url) && <Thumbnail {...cover} projectUrl={undefined} decorative />}
    {ai && <span class="launcher-ai" data-ai={ai} title={t.home.ai[ai]}><span class="sr-only">{t.home.ai[ai]}</span></span>}
  </span>
}

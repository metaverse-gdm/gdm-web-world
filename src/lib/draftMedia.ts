import { languages } from '../i18n'
import type { Language } from '../i18n'
import { mergeTags } from '../components/TagInput'
import type { Draft } from './localPreferences'
import { mediaKey } from './media'
import { splitHighlights } from './highlights'
import { mergeRecruitmentRoles } from './recruitmentRoles'
import { LIMITS, validHighlights, validMediaItem } from './wires'
import type { MediaItem, ProjectFields, ProjectText } from './wires'

/** Convert the former separate cover into the first gallery entry. */
export function foldLegacyCover(draft: Draft): Draft {
  const { thumbnailCid, thumbnailUrl, media, ...rest } = draft
  const url = thumbnailUrl?.trim()
  const cover: MediaItem | undefined = thumbnailCid ? { cid: thumbnailCid, thumb: thumbnailCid }
    : url ? { url } : undefined
  let items = media ?? []
  if (cover) {
    const key = mediaKey(cover)
    const existing = items.find(item => mediaKey(item) === key)
    const first = existing && 'cid' in existing && existing.thumb ? existing : cover
    items = [first, ...items.filter(item => mediaKey(item) !== key)]
  }
  return { ...rest, ...(items.length ? { media: items.slice(0, LIMITS.media) } : {}) }
}

/** Build the same fields for an unsaved preview and for publishing.
 * The caller still validates required text and any supplied URLs before saving.
 */
export function draftToFields(draft: Draft, primary: Language, pendingTag = '', pendingRole = ''): ProjectFields {
  const value = foldLegacyCover(draft)
  const filled = [primary, ...languages.filter(language => language !== primary)].flatMap(language => {
    const source = language === primary ? value : value.translations?.[language]
    if (!source) return []
    const text: ProjectText = { title: source.title.trim(), summary: source.summary.trim(), description: source.description }
    // Never silently promote a translation: the explicitly selected original must be validated as such.
    return language === primary || text.title || text.summary || text.description.trim() ? [{ language, text }] : []
  })
  const [main = { language: primary, text: { title: '', summary: '', description: '' } }, ...others] = filled
  const media = value.media?.filter(item => validMediaItem(item))
  const url = value.url.trim()
  const gameUrl = value.gameUrl?.trim()
  const bgmUrl = value.bgmUrl?.trim()
  const highlights = splitHighlights(value.highlights ?? '')
  const reviewQuestion = value.reviewQuestion?.trim()
  const recruitment = value.recruitment?.enabled ? value.recruitment : undefined
  const contact = recruitment?.contact?.trim()
  return {
    ...main.text, lang: main.language,
    ...(value.kind ? { kind: value.kind } : {}),
    translations: others.length ? Object.fromEntries(others.map(({ language, text }) => [language, text])) : undefined,
    ...(url ? { url } : {}), ...(gameUrl ? { gameUrl } : {}), repoUrl: value.repoUrl.trim() || undefined,
    ...(bgmUrl ? { bgmUrl } : {}), ...(validHighlights(highlights) ? { highlights } : {}),
    tags: mergeTags(mergeTags([], value.tags), pendingTag),
    ...(media?.length ? { media } : {}),
    ...(value.groupId ? { groupId: value.groupId } : {}),
    ...(value.visibility ? { visibility: value.visibility } : {}),
    ...(value.vrchatWorld ? { vrchatWorld: value.vrchatWorld } : {}),
    ...(value.contentRating === 'adult' ? { contentRating: value.contentRating } : {}),
    ...(reviewQuestion ? { reviewQuestion } : {}),
    ...(recruitment ? { recruitment: { roles: mergeRecruitmentRoles(recruitment.roles, pendingRole), description: recruitment.description, ...(contact ? { contact } : {}) } } : {}),
  }
}

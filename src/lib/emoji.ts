export const MAX_PROJECT_REACTIONS = 20
export const MAX_RECENT_EMOJIS = 8
export const COMMON_EMOJIS = [
  '👍', '❤️', '😂', '😮', '😢', '🔥', '🎉', '👏', '🤔', '😍', '🙌', '💯', '⭐', '🎮', '🕹️', '👾',
  '🏆', '💎', '🚀', '✨', '😎', '🥳', '😭', '😱', '🥺', '👀', '💀', '🙏', '💪', '🌸', '🍵',
  '🐱', '🐶', '🌈', '⚡', '🎵', '🎨', '🧩', '🗡️',
] as const
/** Reactions offered with their meaning. Only the emoji is recorded; the wording lives in i18n. */
export const MEANING_EMOJIS = ['🔁', '🤯', '🛠️'] as const
export type MeaningEmoji = typeof MEANING_EMOJIS[number]

export function reactionMeaning(meanings: Record<MeaningEmoji, string>, emoji: string): string | undefined {
  return Object.hasOwn(meanings, emoji) ? meanings[emoji as MeaningEmoji] : undefined
}

const flag = /^\p{Regional_Indicator}{2}$/u
const keycap = /^[#*0-9]\uFE0F?\u20E3$/u
// Approximate the emoji grapheme rules for older engines without Segmenter.
const pictograph = /^\p{Extended_Pictographic}\p{Grapheme_Extend}*\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\p{Grapheme_Extend}*\p{Emoji_Modifier}?)*$/u
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined

export function validEmoji(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 32 || value.trim() !== value
    || new TextEncoder().encode(value).length > 32) return false
  if (flag.test(value) || keycap.test(value)) return true
  return segmenter
    ? /\p{Extended_Pictographic}/u.test(value) && [...segmenter.segment(value)].length === 1
    : pictograph.test(value)
}

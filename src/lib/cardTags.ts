// Approximate chip widths in half-em units, including padding and the gap.
// Wide Unicode text gets twice the budget of Latin text; CSS handles the
// remaining font variance with ellipsis. Always retain the leading tag.
export function splitCardTags(tags: readonly string[], budget = 26) {
  const widths = tags.map(tag => 4 + Array.from(tag).reduce((width, char) => width + (char.codePointAt(0)! <= 255 ? 1 : 2), 0))
  let count = tags.length
  let used = widths.reduce((total, width) => total + width, 0)
  while (count > 1 && used + (count < tags.length ? 6 : 0) > budget) {
    used -= widths[--count]
  }
  return { visible: tags.slice(0, count), hidden: tags.slice(count) }
}

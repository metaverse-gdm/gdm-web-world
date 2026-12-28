import { createPortal } from 'preact/compat'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useMessages } from '../i18n'
import { COMMON_EMOJIS, MEANING_EMOJIS, reactionMeaning, validEmoji } from '../lib/emoji'
import { Icon } from './Icon'

export function EmojiPicker({ id, anchor, recent, onChoose, onClose }: {
  id: string; anchor: HTMLButtonElement; recent: readonly string[]
  onChoose(emoji: string): void; onClose(restoreFocus: boolean): void
}) {
  const t = useMessages()
  const panel = useRef<HTMLDivElement>(null)
  const [custom, setCustom] = useState('')
  // Stay inside the native modal's top layer, outside its scrolling panel.
  // On the catalog, portal to the body like Select.
  const container = anchor.closest('dialog') ?? document.body
  useLayoutEffect(() => {
    const popup = panel.current!
    const viewport = window.visualViewport
    function place() {
      const rect = anchor.getBoundingClientRect()
      const x = viewport?.offsetLeft ?? 0
      const y = viewport?.offsetTop ?? 0
      const width = viewport?.width ?? (document.documentElement.clientWidth || window.innerWidth)
      const height = viewport?.height ?? (document.documentElement.clientHeight || window.innerHeight)
      const popupWidth = Math.min(300, width - 16)
      popup.style.width = `${Math.max(0, popupWidth)}px`
      popup.style.left = `${Math.max(x + 8, Math.min(rect.left, x + width - 8 - popupWidth))}px`
      const typing = popup.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement
      if (typing) {
        // The software keyboard leaves little room and can hide the anchor. Keep the field being typed in on screen instead.
        const fitted = Math.max(0, Math.min(360, popup.scrollHeight + 2, height - 16))
        popup.dataset.placement = 'below'
        popup.style.top = `${Math.max(y + 8, Math.min(rect.bottom + 6, y + height - 8 - fitted))}px`
        popup.style.maxHeight = `${fitted}px`
        popup.scrollTop = popup.scrollHeight
        return
      }
      const below = y + height - 8 - rect.bottom - 6
      const above = rect.top - y - 8 - 6
      const flip = below < Math.min(360, popup.scrollHeight + 2) && above > below
      popup.dataset.placement = flip ? 'above' : 'below'
      popup.style.top = `${flip ? rect.top - 6 : rect.bottom + 6}px`
      popup.style.maxHeight = `${Math.max(0, Math.min(360, flip ? above : below))}px`
      if (rect.height > 0 && (rect.bottom <= y || rect.top >= y + height)) onClose(false)
    }
    function dismissOutside(event: Event) {
      if (event.target instanceof Node && !anchor.contains(event.target) && !popup.contains(event.target)) onClose(false)
    }
    function followScroll(event: Event) {
      if (!(event.target instanceof Node) || !popup.contains(event.target)) place()
    }
    place()
    popup.querySelector<HTMLButtonElement>('.emoji-option')?.focus({ preventScroll: true })
    window.addEventListener('resize', place)
    window.addEventListener('scroll', followScroll, true)
    viewport?.addEventListener('resize', place)
    viewport?.addEventListener('scroll', place)
    document.addEventListener('pointerdown', dismissOutside, true)
    document.addEventListener('focusin', dismissOutside)
    container.addEventListener('animationend', place)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', followScroll, true)
      viewport?.removeEventListener('resize', place)
      viewport?.removeEventListener('scroll', place)
      document.removeEventListener('pointerdown', dismissOutside, true)
      document.removeEventListener('focusin', dismissOutside)
      container.removeEventListener('animationend', place)
    }
  }, [anchor, container, onClose])

  // The emojis with a meaning are always listed first, so a bare duplicate would only take up room.
  const others = recent.filter(emoji => !reactionMeaning(t.reactionMeanings, emoji))
  const options = (emojis: readonly string[]) => emojis.map(emoji =>
    <button type="button" key={emoji} class="emoji-option" aria-label={emoji} onClick={() => onChoose(emoji)}>{emoji}</button>)
  return createPortal(<div id={id} ref={panel} class="emoji-picker" role="dialog" aria-label={t.addReaction}
    onKeyDown={event => {
      if (event.isComposing) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose(true)
      } else if (event.key === 'Tab') {
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input'))
        if (event.shiftKey && document.activeElement === controls[0] || !event.shiftKey && document.activeElement === controls.at(-1)) {
          event.preventDefault()
          controls[event.shiftKey ? controls.length - 1 : 0]?.focus()
        }
      }
    }}>
    <p class="emoji-picker-label">{t.meaningEmojis}</p>
    <div class="emoji-picker-meanings">{MEANING_EMOJIS.map(emoji =>
      <button type="button" key={emoji} class="emoji-option" onClick={() => onChoose(emoji)}>
        <span class="reaction-emoji">{emoji}</span> <span>{t.reactionMeanings[emoji]}</span>
      </button>)}</div>
    {others.length > 0 && <><p class="emoji-picker-label">{t.recentEmojis}</p><div class="emoji-picker-grid emoji-picker-recent">{options(others)}</div></>}
    <p class="emoji-picker-label">{t.commonEmojis}</p>
    <div class="emoji-picker-grid">{options(COMMON_EMOJIS)}</div>
    <form class="emoji-picker-custom" onSubmit={event => {
      event.preventDefault()
      if (validEmoji(custom.trim())) onChoose(custom.trim())
    }}>
      <input aria-label={t.customEmoji} placeholder={t.customEmoji} value={custom} autoComplete="off"
        aria-invalid={!!custom && !validEmoji(custom.trim())} title={t.customEmojiHint}
        onInput={event => setCustom(event.currentTarget.value)} />
      <button type="submit" class="icon-button" aria-label={t.addReaction} disabled={!validEmoji(custom.trim())}><Icon name="plus" /></button>
    </form>
  </div>, container)
}

import { useRef } from 'preact/hooks'
import { useMessages } from '../i18n'

export function AwaitingFeedbackBadge() {
  return <span class="awaiting-feedback-badge">{useMessages().awaitingFeedback}</span>
}

/**
 * Says whose responses the mark leaves out. Marks go away for a moment whenever a peer lists its history again,
 * so once shown the line keeps its place, unseen, instead of moving the list.
 */
export function AwaitingFeedbackHint({ visible }: { visible: boolean }) {
  const t = useMessages()
  const shown = useRef(false)
  shown.current ||= visible
  return shown.current ? <p class="awaiting-feedback-hint" data-held={!visible || undefined}>{t.awaitingFeedbackHint}</p> : null
}

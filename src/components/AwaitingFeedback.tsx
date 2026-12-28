import { useMessages } from '../i18n'

export function AwaitingFeedbackBadge() {
  return <span class="awaiting-feedback-badge">{useMessages().awaitingFeedback}</span>
}

/** Says whose responses the mark leaves out. */
export function AwaitingFeedbackHint() {
  return <p class="awaiting-feedback-hint">{useMessages().awaitingFeedbackHint}</p>
}

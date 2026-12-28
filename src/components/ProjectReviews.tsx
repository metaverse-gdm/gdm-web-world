import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { useAction } from '../hooks/useAction'
import { useAutoGrowTextarea } from '../hooks/useAutoGrowTextarea'
import { useMessages } from '../i18n'
import { rememberFeedbackReturn } from '../lib/feedbackReturn'
import { LocalSaveError } from '../lib/localSaveError'
import type { Runtime } from '../lib/runtime'
import { getDisplayName, getProfile } from '../lib/identity'
import { LIMITS, personId } from '../lib/wires'
import type { ReviewRecord } from '../lib/wires'
import { AuthorLink, ConfirmDialog, DateText, ErrorText, SaveWarning } from './common'
import { Icon } from './Icon'
import { NextFeedback } from './NextFeedback'

function ReviewComposer({ runtime, projectId, review, questionId, onDone }: {
  runtime: Runtime; projectId: string; review?: ReviewRecord; questionId?: string; onDone?(): void
}) {
  const t = useMessages()
  const action = useAction(reason => reason instanceof LocalSaveError ? '' : t.failed)
  // Already published, so sending it as new again would post it twice.
  const [unsaved, setUnsaved] = useState<{ reviewId?: string; text: string }>()
  const [text, setText] = useState(review?.text ?? '')
  const textarea = useAutoGrowTextarea()
  const composing = useRef(false)
  const counterId = useId()
  const remaining = LIMITS.review - text.length
  const showCounter = remaining <= 40
  const description = [questionId, showCounter ? counterId : undefined].filter(Boolean).join(' ')
  const isEdit = !!review

  useLayoutEffect(() => {
    if (isEdit) textarea.current?.focus({ preventScroll: true })
  }, [isEdit, textarea])

  function send() {
    if (action.busy || composing.current || !text.trim()) return
    const self = runtime.getSelf().id
    const posted = unsaved && runtime.getCatalog().reviews.get(projectId)
      ?.find(record => record.reviewId === unsaved.reviewId && personId(record) === self)
    if (posted && unsaved.text === text) return retrySave()
    void action.run(async () => {
      try { await runtime.saveReview(projectId, text, review?.reviewId ?? posted?.reviewId) }
      catch (reason) {
        if (reason instanceof LocalSaveError) setUnsaved({ reviewId: reason.reviewId, text })
        throw reason
      }
      finish()
    })
  }
  function finish() {
    setUnsaved(undefined)
    setText('')
    onDone?.()
  }
  function retrySave() {
    void action.run(async () => {
      await runtime.retryLocalSave()
      finish()
    })
  }

  return <form class="review-composer" onSubmit={event => { event.preventDefault(); send() }}>
    <div class="review-input">
      <textarea ref={textarea} rows={1} maxLength={LIMITS.review} aria-label={t.reviewText} placeholder={t.reviewText}
        aria-describedby={description || undefined}
        value={text} disabled={action.busy} onInput={event => setText(event.currentTarget.value)}
        onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.isComposing || composing.current || event.keyCode === 229 ||
            !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return
          event.preventDefault()
          send()
        }} />
      {review && <button type="button" class="icon-button review-cancel" aria-label={t.cancel} data-tooltip={t.cancel}
        disabled={action.busy} onClick={onDone}><Icon name="close" /></button>}
      <button type="submit" class="icon-button review-send" aria-label={t.postReview} data-tooltip={t.postReview}
        disabled={action.busy || !text.trim()}><Icon name="send" /></button>
    </div>
    {showCounter && <span id={counterId} class="review-length" data-warning={remaining <= 12}>
      <span aria-hidden="true">{remaining}</span><span class="sr-only">{t.reviewRemaining(remaining)}</span>
    </span>}
    {unsaved && <SaveWarning message={t.localSave.review} busy={action.busy} onRetry={() => { if (text.trim()) send(); else retrySave() }} />}
    <ErrorText message={action.error} />
  </form>
}

function ReviewItem({ runtime, review, justSent }: { runtime: Runtime; review: ReviewRecord; justSent?: boolean }) {
  const t = useMessages()
  const author = personId(review)
  const self = runtime.getSelf().id
  const role = runtime.getCatalog().roles.get(self)
  const edit = !!role && self === author
  const remove = edit || role === 'admin'
  const [editing, setEditing] = useState(false)
  const [opener, setOpener] = useState<HTMLButtonElement>()
  const editButton = useRef<HTMLButtonElement>(null)
  const wasEditing = useRef(false)
  const action = useAction(() => t.failed)
  useLayoutEffect(() => {
    if (wasEditing.current && !editing) editButton.current?.focus({ preventScroll: true })
    wasEditing.current = editing
  }, [editing])
  return <li class="review-item" data-just-sent={justSent || undefined}>
    <div class="review-meta">
      <AuthorLink did={author} name={getDisplayName(author, runtime)} imageCid={getProfile(author, runtime)?.imageCid} legacyImage={getProfile(author, runtime)?.legacyImage} />
      <DateText at={review.createdAt} dateOnly />
      {(edit || remove) && <div class="actions review-controls">
        {edit && !editing && <button ref={editButton} type="button" class="icon-button" aria-label={t.editReview} data-tooltip={t.editReview}
          onClick={() => setEditing(true)}><Icon name="edit" /></button>}
        {remove && <button type="button" class="icon-button danger" aria-label={t.deleteReview} data-tooltip={t.deleteReview}
          disabled={action.busy} onClick={event => setOpener(event.currentTarget)}><Icon name="trash" /></button>}
      </div>}
    </div>
    {edit && editing ? <ReviewComposer runtime={runtime} projectId={review.projectId} review={review} onDone={() => setEditing(false)} />
      : <p class="review-text">{review.text}</p>}
    <ErrorText message={action.error} />
    {opener && <ConfirmDialog opener={opener} message={t.confirmReviewDelete} confirm={t.remove} onClose={accepted => {
      setOpener(undefined)
      if (accepted) void action.run(() => runtime.deleteReview(review.projectId, review.reviewId, author))
    }} />}
  </li>
}

/** The way to membership for viewers who cannot post yet. It links to the request form and remembers the work to come back to. */
export function FeedbackApprovalStep({ projectId, runtime }: { projectId: string; runtime: Runtime }) {
  const t = useMessages()
  const pending = runtime.hasPendingApprovalRequest()
  return <>
    <p>{pending && <><span role="status">{t.requestPending}</span>{' '}</>}{t.feedback.afterApproval}</p>
    {!pending && <div class="actions"><a class="button" href="#/new" onClick={() => rememberFeedbackReturn(projectId)}>{t.feedback.howToJoin}</a></div>}
  </>
}

export function ProjectReviews({ projectId, runtime, reviewQuestion, memberOnlyNotice }: {
  projectId: string; runtime: Runtime; reviewQuestion?: string
  /** Replaces the default notice shown in the composer's place to viewers who cannot post. */
  memberOnlyNotice?: ComponentChildren
}) {
  const t = useMessages()
  const id = useId()
  const [sent, setSent] = useState<{ to: string; at: number }>()
  const catalog = runtime.getCatalog()
  const self = runtime.getSelf().id
  const member = !!catalog.roles.get(self)
  const reviews = catalog.reviews.get(projectId) ?? []
  // The same record decides who can read a message when it is sent.
  const visibility = catalog.projects.get(projectId)?.visibility ?? 'public'
  const questionId = reviewQuestion ? `${id}-question` : undefined
  const sentHere = member && sent?.to === projectId ? sent : undefined
  // Newest first, so this is the message that was just sent.
  const sentReview = sentHere && reviews.find(review => personId(review) === self)
  const next = sentHere && <NextFeedback runtime={runtime} sentTo={sentHere.to} sentAt={sentHere.at} />
  const section = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (sent) section.current?.querySelector('[data-just-sent]')?.scrollIntoView({ block: 'nearest' })
  }, [sent])
  return <section ref={section} class="project-reviews section-divider" aria-labelledby={id}>
    <h2 id={id} class="sr-only">{t.reviews}</h2>
    {reviewQuestion && <p id={questionId} class="review-question"><small>{t.reviewQuestionFromAuthor}</small>{reviewQuestion}
      <small class="review-answer-hint">{member ? t.reviewAnswer.member : t.reviewAnswer.visitor} {t.reviewAnswer.readers[visibility]}</small></p>}
    {member ? <ReviewComposer projectId={projectId} runtime={runtime} questionId={questionId}
      onDone={() => setSent({ to: projectId, at: Date.now() })} />
      : memberOnlyNotice ?? <div class="feedback-notice">
        <p>{t.feedback.approvalNeeded}</p>
        <FeedbackApprovalStep projectId={projectId} runtime={runtime} />
      </div>}
    {!sentReview && next}
    {reviews.length ? <ul class="review-list">{reviews.flatMap(review => [
      <ReviewItem key={`${personId(review)}:${review.reviewId}`} runtime={runtime} review={review} justSent={review === sentReview} />,
      // Below the sent message: on a phone the panel would otherwise push it off the screen.
      review === sentReview && <li key="next" class="review-next">{next}</li>,
    ])}</ul>
      : null}
  </section>
}

import { useContext, useLayoutEffect, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { useAction } from '../../hooks/useAction'
import { useAutoGrowTextarea } from '../../hooks/useAutoGrowTextarea'
import { personHref, threadHref } from '../../hooks/useHashRoute'
import { useMessages } from '../../i18n'
import type { ReplyView, ThreadView } from '../../lib/library/view'
import type { Runtime } from '../../lib/runtime'
import { isHttpsUrl, LIMITS, personId } from '../../lib/wires'
import type { ProjectRecord } from '../../lib/wires'
import { ambientPointerQuery } from '../CardAmbient'
import { BackLink, ConfirmDialog, EmptyState, ErrorText } from '../common'
import { Icon } from '../Icon'
import { MarkdownView } from '../MarkdownView'
import { ToastContext } from '../Toast'
import { LearnButton } from './BoardPage'
import { AgentBadge, LockChip, nameOf, PlayLink, TimeText, useLibrary, WorkCover } from './shared'

const FIRST_REPLIES = 20
const postId = (id: string) => `library-post-${id}`

/** Markdown, plus images that stand alone on a line. */
export function ThreadText({ text }: { text: string }) {
  const parts: ComponentChildren[] = []
  let buffer: string[] = []
  let fence: string | undefined
  const flush = () => {
    if (buffer.join('').trim()) parts.push(<MarkdownView key={parts.length} text={buffer.join('\n')} tables />)
    buffer = []
  }
  for (const line of text.split(/\r?\n/)) {
    const mark = /^\s*(```|~~~)/.exec(line)?.[1]
    if (mark) fence = fence === undefined ? mark : fence === mark ? undefined : fence
    const image = fence === undefined ? /^\s*!\[([^\]]*)\]\((\S+)\)\s*$/.exec(line) : null
    if (image && isHttpsUrl(image[2])) {
      flush()
      parts.push(<img key={parts.length} src={image[2]} alt={image[1]} loading="lazy" decoding="async" referrerpolicy="no-referrer" />)
    } else buffer.push(line)
  }
  flush()
  return <div class="library-text">{parts}</div>
}

export function ReplyText({ reply, thread, onJump }: { reply: ReplyView; thread: ThreadView; onJump(id: string): void }) {
  const t = useMessages().library
  const parts = reply.text.split(/(>>\d{1,6})/)
  return <p class="library-reply-text">{parts.map((part, index) => {
    const id = index % 2 ? reply.refs.get(Number(part.slice(2))) : undefined
    // The numbers can differ from what the writer saw when a late reply arrived in between.
    const number = id === thread.id ? 1 : thread.replies.find(entry => entry.id === id)?.number
    return id !== undefined && number !== undefined
      ? <button key={index} type="button" class="library-ref" aria-label={t.goTo(number)} onClick={() => onJump(id)}>{`>>${number}`}</button> : part
  })}</p>
}

function Author({ did, agent, runtime }: { did: string; agent: boolean; runtime: Runtime }) {
  return <><a class="library-author" href={personHref(did)}><bdi>{nameOf(did, runtime)}</bdi></a>{agent && <AgentBadge />}</>
}

function WorkPanel({ project, title, runtime }: { project: ProjectRecord; title: string; runtime: Runtime }) {
  const t = useMessages().library
  const [attention, setAttention] = useState(false)
  const [fine] = useState(() => window.matchMedia(ambientPointerQuery).matches)
  const reviews = runtime.getCatalog().reviews.get(project.projectId) ?? []
  return <section class="library-work" aria-label={title} onPointerEnter={() => setAttention(true)} onPointerLeave={() => setAttention(false)}
    onFocusIn={() => setAttention(true)} onFocusOut={() => setAttention(false)}>
    <WorkCover project={project} runtime={runtime} active={!fine || attention} />
    <div class="library-work-body">
      <div class="library-work-title"><h2>{title}</h2><PlayLink project={project} runtime={runtime} /></div>
      {reviews.slice(0, 2).map(review => <p key={`${personId(review)} ${review.reviewId}`}><b><bdi>{nameOf(personId(review), runtime)}</bdi></b>{review.text}</p>)}
      <a href={`#/p/${project.projectId}`}>{t.seeReviews}</a>
    </div>
  </section>
}

export function ThreadPage({ runtime, threadId }: { runtime: Runtime; threadId: string }) {
  const messages = useMessages()
  const t = messages.library
  const model = useLibrary(runtime)
  const showToast = useContext(ToastContext)
  const action = useAction()
  const sending = useAction()
  const field = useAutoGrowTextarea()
  const [text, setText] = useState('')
  const [all, setAll] = useState(false)
  const [target, setTarget] = useState<string>()
  const [deleting, setDeleting] = useState<{ item: 'thread' | 'reply'; id: string; opener: HTMLElement }>()
  useLayoutEffect(() => {
    if (!target) return
    const element = document.getElementById(postId(target))
    element?.scrollIntoView?.({ block: 'center' })
    element?.focus({ preventScroll: true })
    setTarget(undefined)
  }, [target])

  // A direct link still opens a thread whose work is hidden from lists; its cover stays covered.
  const thread = runtime.library.view().threads.find(entry => entry.id === threadId)
  if (!thread) return <EmptyState message={t.missing}><BackLink href="#/library" label={t.back} /></EmptyState>
  const { catalog, self, member } = model
  const project = thread.projectId === undefined ? undefined : catalog.projects.get(thread.projectId)
  const title = model.titleOf(thread.projectId)
  const group = model.groupName(thread.groupId)
  const skill = model.skills.find(entry => entry.threadId === threadId)
  const replies = all ? thread.replies : thread.replies.slice(0, FIRST_REPLIES)
  const related = project ? model.threads.filter(entry => entry.projectId === project.projectId && entry.id !== threadId).slice(0, 5) : []
  const mayDelete = (author: string) => member && (author === self || catalog.roles.get(self) === 'admin')
  const bookmarked = runtime.libraryLocal.bookmarks().includes(threadId)
  const jump = (id: string) => { setAll(true); setTarget(id) }
  function quote(number: number) {
    setText(value => `${value}${value && !value.endsWith('\n') ? '\n' : ''}>>${number} `.slice(0, LIMITS.replyText))
    field.current?.focus()
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(`${location.origin}${location.pathname}${threadHref(threadId)}`)
      showToast({ message: t.linkCopied, kind: 'status' })
    } catch { showToast({ message: messages.copyFailed, kind: 'alert' }) }
  }
  function send() {
    if (!text.trim()) return
    void sending.run(async () => {
      const id = await runtime.library.reply(threadId, { text })
      setText('')
      jump(id)
    })
  }

  return <>
    <a class="library-back" href="#/library"><Icon name="arrowLeft" />{t.back}</a>
    <div class="library-columns">
      <div class="library-thread">
        <div class="library-thread-head"><span class="library-kind" data-kind={thread.kind}>{t.kinds[thread.kind]}</span><h1>{thread.title}</h1>
          <span class="library-thread-count">{t.replyCount(thread.replyCount)}</span></div>
        <article id={postId(threadId)} tabIndex={-1} class="library-first">
          <div class="library-meta"><b class="library-number">1</b><Author did={thread.author} agent={thread.agent} runtime={runtime} /><TimeText at={thread.createdAt} />
            <span class="library-game">{title ?? t.general}</span>{group && <LockChip>{group}</LockChip>}
            {skill && <a class="library-skill-link" href="#/library/skills"><Icon name="wrench" />Skill <code>v{skill.version}</code><TimeText at={skill.updatedAt} /></a>}</div>
          <ThreadText text={thread.text} />
          <div class="library-actions">
            <button type="button" class="library-vote" aria-pressed={thread.voted} aria-label={`${t.vote} ${thread.votes}`} disabled={!member || action.busy}
              onClick={() => void action.run(() => runtime.library.setMark('vote', threadId, !thread.voted))}><Icon name="arrowUp" />{thread.votes}</button>
            <LearnButton runtime={runtime} threadId={threadId} wide />
            <button type="button" class="icon-button" aria-pressed={bookmarked} aria-label={t.bookmark} title={t.bookmark}
              onClick={() => runtime.libraryLocal.toggleBookmark(threadId)}><Icon name="bookmark" /></button>
            <button type="button" class="icon-button" aria-label={t.copyLink} title={t.copyLink} onClick={() => void copyLink()}><Icon name="link" /></button>
            {runtime.library.canPin(thread.groupId) && <button type="button" class="icon-button" aria-pressed={thread.pinned} aria-label={thread.pinned ? t.unpin : t.pin}
              title={thread.pinned ? t.unpin : t.pin} disabled={action.busy}
              onClick={() => void action.run(() => runtime.library.setMark('pin', threadId, !thread.pinned))}><Icon name="pin" /></button>}
            {mayDelete(thread.author) && <button type="button" class="icon-button danger" aria-label={t.deleteThread} title={t.deleteThread} disabled={action.busy}
              onClick={event => setDeleting({ item: 'thread', id: threadId, opener: event.currentTarget })}><Icon name="trash" /></button>}
          </div>
          <ErrorText message={action.error} />
        </article>
        {replies.length > 0 && <ol class="library-reply-list" aria-label={t.replies}>
          {replies.map(reply => <li key={reply.id} id={postId(reply.id)} tabIndex={-1} data-deleted={reply.deleted}>
            <div class="library-meta"><b class="library-number">{reply.number}</b>
              {!reply.deleted && <><Author did={reply.author} agent={reply.agent} runtime={runtime} /><TimeText at={reply.createdAt} />
                <span class="library-reply-actions">
                  {mayDelete(reply.author) && <button type="button" aria-label={`${t.deleteReply} ${reply.number}`} title={t.deleteReply} disabled={action.busy}
                    onClick={event => setDeleting({ item: 'reply', id: reply.id, opener: event.currentTarget })}><Icon name="trash" /></button>}
                  {member && <button type="button" aria-label={t.replyTo(reply.number)} onClick={() => quote(reply.number)}>{t.reply}</button>}
                </span></>}</div>
            {reply.deleted ? <p class="library-reply-text">{t.deleted}</p> : <ReplyText reply={reply} thread={thread} onJump={jump} />}
          </li>)}
        </ol>}
        {thread.replies.length > replies.length && <button type="button" class="library-more" onClick={() => setAll(true)}>{t.more(thread.replies.length - replies.length)}</button>}
        {member ? <form class="library-reply-form" onSubmit={event => { event.preventDefault(); send() }}>
          <textarea ref={field} rows={1} aria-label={t.write} placeholder={t.write} value={text} maxLength={LIMITS.replyText} disabled={sending.busy}
            onInput={event => setText(event.currentTarget.value)} />
          <button type="submit" class="primary" disabled={sending.busy || !text.trim()}>{t.send}</button>
        </form> : <a class="button library-request" href="#/new">{t.needsApproval}</a>}
        <ErrorText message={sending.error} />
      </div>
      {project && <aside class="library-aside" aria-label={t.related}>
        <WorkPanel project={project} title={title!} runtime={runtime} />
        {related.length > 0 && <section class="library-related"><h2>{t.sameGame}</h2>{related.map(entry => <a key={entry.id} href={threadHref(entry.id)}>{entry.title}</a>)}</section>}
      </aside>}
    </div>
    {deleting && <ConfirmDialog message={t.confirmDelete} confirm={t.remove} opener={deleting.opener} onClose={accepted => {
      const { item, id } = deleting
      setDeleting(undefined)
      if (accepted) void action.run(async () => {
        await runtime.library.remove(item, id)
        if (item === 'thread') location.hash = '#/library'
      })
    }} />}
  </>
}

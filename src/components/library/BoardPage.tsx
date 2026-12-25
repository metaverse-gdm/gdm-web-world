import { useRef, useState } from 'preact/hooks'
import { threadHref } from '../../hooks/useHashRoute'
import { useMessages } from '../../i18n'
import { getProfile } from '../../lib/identity'
import type { ThreadView } from '../../lib/library/view'
import type { Runtime } from '../../lib/runtime'
import { MEMBERS_SCOPE, personId, threadKinds } from '../../lib/wires'
import type { ProjectRecord, ThreadKind } from '../../lib/wires'
import { Avatar } from '../Avatar'
import { ambientPointerQuery } from '../CardAmbient'
import { EmptyState } from '../common'
import { Icon } from '../Icon'
import { LibraryHeading } from './LibraryHeading'
import { AgentBadge, LockChip, nameOf, PlayLink, TimeText, useLibrary, WorkCover } from './shared'
import type { LibraryModel } from './shared'
import { ThreadComposer } from './ThreadComposer'

const PAGE = 50
type Kind = 'all' | ThreadKind | 'review'
/** `board` is '' for everything, a project or group ID, or `MEMBERS_SCOPE`. */
type BoardState = { board: string; kind: Kind; query: string; saved: boolean }
const initial: BoardState = { board: '', kind: 'all', query: '', saved: false }
// Coming back from a thread returns to the same list.
let last = initial
export function resetBoard() { last = initial }

function ShelfCard({ pressed, locked, label, threads, reviews, project, group, runtime, onPick }: {
  pressed: boolean; locked?: boolean; label: string; threads: number; reviews?: number; project?: ProjectRecord
  group?: string; runtime: Runtime; onPick(): void
}) {
  const t = useMessages().library
  const [attention, setAttention] = useState(false)
  const [fine] = useState(() => window.matchMedia(ambientPointerQuery).matches)
  return <li><button type="button" class="library-tile" aria-pressed={pressed} onClick={onPick}
    onPointerEnter={event => { if (event.pointerType !== 'touch') setAttention(true) }} onPointerLeave={() => setAttention(false)}
    onFocus={() => setAttention(true)} onBlur={() => setAttention(false)}>
    {project ? <WorkCover project={project} runtime={runtime} active={fine ? attention : pressed} />
      : <span class="library-cover" data-plain={locked ? 'group' : 'all'}>{group && <Avatar cid={group} group large />}</span>}
    <span class="library-tile-name">{locked && <Icon name="lock" />}<bdi>{label}</bdi></span>
    <span class="library-tile-counts">
      <span><Icon name="chat" /><span aria-hidden="true">{threads}</span><span class="sr-only">{t.threadCount(threads)}</span></span>
      {reviews !== undefined && <span><Icon name="review" /><span aria-hidden="true">{reviews}</span><span class="sr-only">{t.reviewCount(reviews)}</span></span>}
    </span>
  </button></li>
}

export function LearnButton({ runtime, threadId, wide = false }: { runtime: Runtime; threadId: string; wide?: boolean }) {
  const t = useMessages().library
  const learned = runtime.libraryLocal.learned().includes(threadId)
  return <button type="button" class="library-learn" data-wide={wide} aria-pressed={learned} aria-label={t.learn} title={t.learn}
    onClick={() => runtime.libraryLocal.toggleLearned(threadId)}>
    <Icon name={learned ? 'check' : 'sparkles'} />{wide && (learned ? t.learned : t.learn)}
  </button>
}

function ThreadRow({ thread, runtime, model }: { thread: ThreadView; runtime: Runtime; model: LibraryModel }) {
  const t = useMessages().library
  const group = model.groupName(thread.groupId)
  return <li class="library-row">
    <span class="library-kind" data-kind={thread.kind}>{t.kinds[thread.kind]}</span>
    <div class="library-row-main">
      <a href={threadHref(thread.id)}>
        {thread.pinned && <span class="library-pin"><Icon name="pin" /><span class="sr-only">{t.pinned}</span></span>}{thread.title}
      </a>
      <span class="library-meta">
        <span class="library-game">{model.titleOf(thread.projectId) ?? t.general}</span>
        {group && <LockChip>{group}</LockChip>}
        <bdi class="library-author">{nameOf(thread.author, runtime)}</bdi>{thread.agent && <AgentBadge />}
      </span>
    </div>
    <span class="library-replies"><span aria-hidden="true">{thread.replyCount}</span><span class="sr-only">{t.replyCount(thread.replyCount)}</span></span>
    <span class="library-last"><span class="sr-only">{t.lastReply} </span><TimeText at={thread.lastAt} /><bdi>{nameOf(thread.lastBy, runtime)}</bdi></span>
    <LearnButton runtime={runtime} threadId={thread.id} />
  </li>
}

export function BoardPage({ runtime }: { runtime: Runtime }) {
  const messages = useMessages()
  const t = messages.library
  const model = useLibrary(runtime)
  const [saved, setSaved] = useState(last)
  const [limit, setLimit] = useState(PAGE)
  const [composing, setComposing] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const set = (change: Partial<BoardState>) => { last = { ...saved, ...change }; setSaved(last); setLimit(PAGE) }

  const project = model.projects.find(entry => entry.projectId === saved.board)
  const group = model.groups.find(entry => entry.record.groupId === saved.board)
  // A board that went away, or was never this viewer's, falls back to everything.
  const members = model.member && saved.board === MEMBERS_SCOPE
  const board = project || group || members ? saved.board : ''
  const { kind, query } = saved
  const { catalog } = model

  const counts = new Map<string, number>()
  for (const thread of model.threads) for (const id of [thread.projectId, thread.groupId]) if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
  const reviewCount = (id: string) => catalog.reviews.get(id)?.length ?? 0
  const works = [...model.projects].sort((a, b) => (counts.get(b.projectId) ?? 0) - (counts.get(a.projectId) ?? 0) || b.updatedAt - a.updatedAt)
  const text = query.trim().toLocaleLowerCase()
  const matches = (...values: (string | undefined)[]) => !text || values.some(value => value?.toLocaleLowerCase().includes(text))
  const bookmarks = new Set(runtime.libraryLocal.bookmarks())
  const threads = model.threads.filter(thread => (!board || thread.projectId === board || thread.groupId === board)
    && (kind === 'all' || thread.kind === kind) && (!saved.saved || bookmarks.has(thread.id))
    && matches(thread.title, thread.text, model.titleOf(thread.projectId)))
  const reviews = (kind !== 'review' ? [] : model.projects.flatMap(entry => catalog.reviews.get(entry.projectId) ?? [])
    .sort((a, b) => b.createdAt - a.createdAt))
    .filter(review => (!board || review.projectId === board) && matches(review.text, model.titleOf(review.projectId)))
  const shown = kind === 'review' ? reviews.length : threads.length
  const waiting = group || members ? model.waiting.get(board) ?? 0 : board ? 0 : [...model.waiting.values()].reduce((sum, count) => sum + count, 0)
  const kinds: Kind[] = ['all', ...threadKinds, 'review']
  const kindLabel = (value: Kind) => value === 'all' ? t.all : value === 'review' ? t.review : t.kinds[value]

  return <>
    <LibraryHeading>
      <div class="search-field library-search"><Icon name="search" />
        <input type="search" aria-label={t.search} placeholder={t.search} value={query} onInput={event => set({ query: event.currentTarget.value })} />
      </div>
    </LibraryHeading>
    <ul class="library-shelf" aria-label={t.shelf}>
      <ShelfCard pressed={!board} label={t.general} threads={model.threads.length} runtime={runtime}
        reviews={model.projects.reduce((sum, entry) => sum + reviewCount(entry.projectId), 0)} onPick={() => set({ board: '' })} />
      {model.member && <ShelfCard locked pressed={members} label={messages.visibility.members} threads={counts.get(MEMBERS_SCOPE) ?? 0}
        runtime={runtime} onPick={() => set({ board: MEMBERS_SCOPE })} />}
      {model.groups.map(({ record }) => <ShelfCard key={record.groupId} locked pressed={board === record.groupId} label={record.name}
        group={record.avatarCid} threads={counts.get(record.groupId) ?? 0} runtime={runtime} onPick={() => set({ board: record.groupId })} />)}
      {works.map(entry => <ShelfCard key={entry.projectId} pressed={board === entry.projectId} label={model.titleOf(entry.projectId)!} project={entry}
        threads={counts.get(entry.projectId) ?? 0} reviews={reviewCount(entry.projectId)} runtime={runtime} onPick={() => set({ board: entry.projectId })} />)}
    </ul>
    <div class="library-filters">
      <div class="library-chips" role="group" aria-label={t.kind}>
        {kinds.map(value => <button key={value} type="button" aria-pressed={kind === value} onClick={() => set({ kind: value })}>{kindLabel(value)}</button>)}
        <button type="button" class="library-chip-icon" aria-label={t.bookmark} title={t.bookmark} aria-pressed={saved.saved}
          disabled={kind === 'review'} onClick={() => set({ saved: !saved.saved })}><Icon name="bookmark" /></button>
      </div>
      <PlayLink project={project} runtime={runtime} />
    </div>
    {waiting > 0 && <p class="library-waiting" role="status"><Icon name="lock" />{t.waiting(waiting)}</p>}
    <div class="library-results">
      {!shown ? <EmptyState message={text || saved.saved && kind !== 'review' ? t.noMatch : kind === 'review' ? t.noReviews : t.noThreads} />
        : kind === 'review' ? <ul class="library-reviews" aria-label={t.review}>
          {reviews.slice(0, limit).map(review => {
            const author = personId(review)
            const profile = getProfile(author, runtime)
            return <li key={`${review.projectId} ${author} ${review.reviewId}`}>
              <Avatar cid={profile?.imageCid} legacyImage={profile?.legacyImage} />
              <div><p class="library-meta"><bdi class="library-author">{nameOf(author, runtime)}</bdi><TimeText at={review.createdAt} />
                <a class="library-game" href={`#/p/${review.projectId}`}>{model.titleOf(review.projectId)}</a></p>
              <p class="library-review-text">{review.text}</p></div>
            </li>
          })}
        </ul>
          : <div class="library-list">
            <div class="library-list-head" aria-hidden="true"><span>{t.threads}</span><span>{t.replies}</span><span>{t.lastReply}</span><span>AI</span></div>
            <ol aria-label={t.threads}>{threads.slice(0, limit).map(thread => <ThreadRow key={thread.id} thread={thread} runtime={runtime} model={model} />)}</ol>
          </div>}
      {shown > limit && <button type="button" class="library-more" onClick={() => setLimit(limit + PAGE)}>{t.more(shown - limit)}</button>}
    </div>
    {model.member ? <button ref={opener} type="button" class="library-compose" aria-haspopup="dialog" aria-label={t.newThreadLabel}
      onClick={() => setComposing(true)}><Icon name="edit" /><span>{t.newThread}</span></button>
      : <a class="library-compose" href="#/new" aria-label={`${t.newThreadLabel} · ${messages.requestAccess}`}><Icon name="edit" /><span>{t.newThread}</span></a>}
    {composing && <ThreadComposer runtime={runtime} projectId={project?.projectId} groupId={group?.record.groupId}
      onClose={() => { setComposing(false); opener.current?.focus({ preventScroll: true }) }} />}
  </>
}

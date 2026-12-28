import { useCallback, useId, useRef, useState } from 'preact/hooks'
import { useMessages } from '../i18n'
import { MAX_PROJECT_REACTIONS, reactionMeaning } from '../lib/emoji'
import { LocalSaveError } from '../lib/localSaveError'
import type { Runtime } from '../lib/runtime'
import { ErrorText, SaveWarning } from './common'
import { EmojiPicker } from './EmojiPicker'
import { Icon } from './Icon'
import { ProjectHomeButton } from './AddToHome'

export function ProjectReactions({ projectId, runtime, compact = false }: { projectId: string; runtime: Runtime; compact?: boolean }) {
  const t = useMessages()
  const pickerId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState<{ emoji: string; active: boolean }>()
  const [failed, setFailed] = useState(false)
  const [lastSent, setLastSent] = useState<string>()
  const [unsaved, setUnsaved] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const member = !!runtime.getCatalog().roles.get(runtime.getSelf().id)
  const reactions = runtime.getProjectReactions(projectId)
  const displayed = reactions.map(reaction => pending?.emoji === reaction.emoji ? {
    ...reaction, mine: pending.active, count: reaction.count + Number(pending.active) - Number(reaction.mine),
  } : reaction)
  if (pending?.active && !displayed.some(reaction => reaction.emoji === pending.emoji)) {
    displayed.push({ emoji: pending.emoji, count: 1, mine: true })
  }
  const visible = displayed.filter(reaction => reaction.count > 0).sort((a, b) => b.count - a.count)
  // A card has room for three. The viewer's own come first, or a reaction just sent would seem lost.
  const rank = (reaction: typeof visible[number]) => !reaction.mine ? 2 : reaction.emoji === lastSent ? 0 : 1
  const shown = compact ? new Set([...visible].sort((a, b) => rank(a) - rank(b)).slice(0, 3)) : undefined
  const capped = visible.filter(reaction => reaction.mine).length >= MAX_PROJECT_REACTIONS
  const closePicker = useCallback((restoreFocus: boolean) => {
    setOpen(false)
    if (restoreFocus) trigger.current?.focus({ preventScroll: true })
  }, [])
  async function toggle(emoji: string, active: boolean) {
    if (!member || pending || active && capped) return
    setFailed(false)
    setPending({ emoji, active })
    if (active) setLastSent(emoji)
    try {
      await runtime.setReaction(projectId, emoji, active)
      setUnsaved(false)
      if (active) runtime.preferences.rememberEmoji(emoji)
    } catch (reason) {
      if (reason instanceof LocalSaveError) setUnsaved(true)
      else setFailed(true)
    } finally { setPending(undefined) }
  }
  async function retrySave() {
    setRetrying(true)
    try {
      await runtime.retryLocalSave()
      setUnsaved(false)
    } catch { /* The warning stays until a save succeeds. */ }
    finally { setRetrying(false) }
  }
  return <div class="project-reactions" data-compact={compact}>
    {(shown ? visible.filter(reaction => shown.has(reaction)) : visible).map(({ emoji, count, mine }) => {
      const label = !member ? t.reactionsMember : mine ? t.removeReaction : capped ? t.reactionLimit : t.addReaction
      const meaning = reactionMeaning(t.reactionMeanings, emoji)
      return <button key={emoji} type="button" class="reaction-chip" aria-label={`${meaning ? `${emoji} ${meaning}` : emoji} ${count} · ${label}`} aria-pressed={mine}
        data-tooltip={compact && meaning ? `${meaning} · ${label}` : label} disabled={!member} aria-disabled={!!pending || !mine && capped} onClick={event => {
          if (mine && count === 1 && document.activeElement === event.currentTarget) trigger.current?.focus({ preventScroll: true })
          void toggle(emoji, !mine)
        }}>
        <span class="reaction-emoji">{emoji}</span>{!compact && meaning && <span>{meaning}</span>}{count >= 2 && <span>{count}</span>}
      </button>
    })}
    {member && <button ref={trigger} type="button" class="reaction-button reaction-add" aria-label={t.addReaction}
      aria-haspopup="dialog" aria-expanded={open && !capped} aria-controls={open ? pickerId : undefined}
      aria-disabled={capped || !!pending} data-tooltip={capped ? t.reactionLimit : t.addReaction}
      onClick={() => { if (!capped && !pending) setOpen(!open) }}><Icon name="reaction" /></button>}
    <ProjectHomeButton project={runtime.getCatalog().projects?.get(projectId)} />
    {open && member && !capped && trigger.current && <EmojiPicker id={pickerId} anchor={trigger.current}
      recent={runtime.preferences.getRecentEmojis()} onClose={closePicker} onChoose={emoji => {
        closePicker(true)
        if (!visible.some(reaction => reaction.emoji === emoji && reaction.mine)) void toggle(emoji, true)
      }} />}
    {unsaved ? <SaveWarning message={t.localSave.reaction} busy={retrying || !!pending} onRetry={() => { void retrySave() }} />
      : failed && <ErrorText message={t.failed} />}
  </div>
}

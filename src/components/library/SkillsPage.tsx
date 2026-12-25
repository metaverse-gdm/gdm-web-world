import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useAction } from '../../hooks/useAction'
import { threadHref } from '../../hooks/useHashRoute'
import { useMessages } from '../../i18n'
import { getProfile } from '../../lib/identity'
import { skillCommand } from '../../lib/library/skillPackage'
import type { SkillView } from '../../lib/library/view'
import type { Runtime } from '../../lib/runtime'
import { staysWithin } from '../../lib/scope'
import { MEMBERS_SCOPE } from '../../lib/wires'
import { Avatar } from '../Avatar'
import { ConfirmDialog, EmptyState, ErrorText } from '../common'
import { Icon } from '../Icon'
import { ToastContext } from '../Toast'
import { PickMenu } from './PickMenu'
import { LockChip, nameOf, TimeText, useLibrary } from './shared'
import type { LibraryModel } from './shared'

const PUBLIC = 'public'
const SPINES = 6
/** Uploads may hold files that repacking drops, so this only stops what could never fit. */
const MAX_UPLOAD = 1024 * 1024
const COPIED_MS = 1400
const spine = (name: string) => [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 9973, 7) % SPINES

function save(fileName: string, bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([bytes.slice()], { type: 'application/zip' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

function AddSkill({ runtime, model, groupId, onClose }: { runtime: Runtime; model: LibraryModel; groupId?: string; onClose(): void }) {
  const messages = useMessages()
  const t = messages.libraryMake
  const action = useAction()
  const showToast = useContext(ToastContext)
  const panel = useRef<HTMLFormElement>(null)
  const [file, setFile] = useState<File>()
  const [threadId, setThreadId] = useState('')
  const [projectId, setProjectId] = useState('')
  const [chosen, setChosen] = useState(groupId ?? MEMBERS_SCOPE)
  const [checked, setChecked] = useState(false)
  const article = model.threads.find(entry => entry.id === threadId)
  const game = article ? article.projectId ?? '' : projectId
  // A skill made from a limited thread never reaches more people than the thread.
  const allowed = (value: string) => staysWithin(article?.groupId, value === PUBLIC ? undefined : value)
  const scope = allowed(chosen) ? chosen : article!.groupId!
  const large = !!file && file.size > MAX_UPLOAD
  const ready = !!file && !large && !!scope && (scope !== PUBLIC || checked)

  const latest = useRef({ busy: false, onClose })
  latest.current = { busy: action.busy, onClose }
  useLayoutEffect(() => {
    panel.current?.querySelector<HTMLElement>('input')?.focus({ preventScroll: true })
    const outside = (event: Event) => {
      if (!latest.current.busy && event.target instanceof Element && !event.target.closest('.library-add')) latest.current.onClose()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || latest.current.busy) return
      event.preventDefault()
      latest.current.onClose()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', escape) }
  }, [])

  return <form ref={panel} class="library-add-panel" aria-label={t.add} onSubmit={event => {
    event.preventDefault()
    if (!ready) return
    void action.run(async () => {
      const added = await runtime.library.addSkill(new Uint8Array(await file.arrayBuffer()), {
        ...(game && { projectId: game }), ...(article && { threadId }), ...(scope !== PUBLIC && { groupId: scope }) })
      showToast({ message: t.added(added.name, added.version), kind: 'status' })
      onClose()
    })
  }}>
    <label class="library-file"><Icon name="plus" /><span>{file?.name ?? t.file}</span>
      <input type="file" accept=".zip,application/zip" disabled={action.busy} onChange={event => setFile(event.currentTarget.files?.[0])} /></label>
    <div class="library-field"><span aria-hidden="true">{t.article}</span>
      <PickMenu name={t.article} value={threadId} disabled={action.busy} onChange={value => { setThreadId(value); setChecked(false) }}
        options={[{ value: '', label: t.noArticle, mark: <Icon name="book" /> },
          ...model.threads.map(entry => ({ value: entry.id, label: entry.title, mark: <Icon name={entry.groupId ? 'lock' : 'chat'} /> }))]} /></div>
    <div class="library-field"><span aria-hidden="true">{t.game}</span>
      <PickMenu name={t.game} value={game} disabled={action.busy || !!article} onChange={setProjectId}
        options={[{ value: '', label: messages.library.general, mark: <Icon name="book" /> },
          ...model.projects.map(entry => ({ value: entry.projectId, label: model.titleOf(entry.projectId)!, mark: <Icon name="gamepad" /> }))]} /></div>
    <fieldset disabled={action.busy}><legend>{t.scope}</legend>
      {[{ value: MEMBERS_SCOPE, label: messages.library.composer.members }, ...model.groups.map(({ record }) => ({ value: record.groupId, label: record.name })), { value: PUBLIC, label: messages.library.composer.everyone }]
        .map(({ value, label }) => <label key={value}><input type="radio" name="library-skill-scope" checked={scope === value} disabled={!allowed(value)} onChange={() => { setChosen(value); setChecked(false) }} />
          <Icon name={value === PUBLIC ? 'globe' : 'lock'} />{label}</label>)}
    </fieldset>
    <label class="library-private" data-shown={scope === PUBLIC}><input type="checkbox" checked={checked} disabled={scope !== PUBLIC || action.busy}
      onChange={event => setChecked(event.currentTarget.checked)} />{t.privateCheck}</label>
    <ErrorText message={large ? t.tooLarge : action.error} />
    <button type="submit" class="library-violet" disabled={!ready || action.busy}>{t.submit}</button>
  </form>
}

function SkillCard({ skill, runtime, model }: { skill: SkillView; runtime: Runtime; model: LibraryModel }) {
  const messages = useMessages()
  const t = messages.libraryMake
  const action = useAction()
  const showToast = useContext(ToastContext)
  const [copied, setCopied] = useState(false)
  const [opener, setOpener] = useState<HTMLElement>()
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(timer.current), [])
  const game = model.titleOf(skill.projectId)
  const group = model.groupName(skill.groupId)
  const source = model.threads.find(entry => entry.id === skill.threadId)
  const mine = model.member && (skill.author === model.self || model.catalog.roles.get(model.self) === 'admin')
  async function copy() {
    try {
      await navigator.clipboard.writeText(skillCommand(skill))
      setCopied(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), COPIED_MS)
    } catch { showToast({ message: messages.copyFailed, kind: 'alert' }) }
  }
  return <li class="library-skill">
    <div class="library-skill-head"><span class="library-spine" data-tone={spine(skill.name)} aria-hidden="true" />
      <div><h2>{skill.name}</h2><span class="library-meta"><span class="library-game">{game ?? messages.library.general}</span>{group && <LockChip>{group}</LockChip>}</span></div>
      {mine && <button type="button" class="library-quiet" aria-label={t.remove(skill.name)} title={t.remove(skill.name)} disabled={action.busy}
        onClick={event => setOpener(event.currentTarget)}><Icon name="trash" /></button>}
    </div>
    <p class="library-skill-source">{source ? <a href={threadHref(source.id)}>{source.title}</a> : skill.description}</p>
    <p class="library-skill-facts"><code>v{skill.version}</code><TimeText at={skill.updatedAt} /><bdi>{nameOf(skill.author, runtime)}</bdi>
      <span class="library-downloads" title={t.downloads(skill.downloads)}><Icon name="download" /><span aria-hidden="true">{skill.downloads}</span><span class="sr-only">{t.downloads(skill.downloads)}</span></span></p>
    <div class="library-skill-actions">
      <button type="button" class="library-violet" aria-label={t.zipLabel(skill.name)} disabled={action.busy} onClick={() => void action.run(async () => {
        const { fileName, bytes } = await runtime.library.readSkill(skill.id)
        save(fileName, bytes)
        // The file is already saved; a count that cannot be sent is not the reader's problem.
        if (model.member) void runtime.library.countDownload(skill.id).catch(() => undefined)
      })}><Icon name="download" />{t.zip}</button>
      <button type="button" class="library-command" aria-label={t.commandLabel(skill.name)} title={skillCommand(skill)} onClick={() => void copy()}>
        <Icon name={copied ? 'check' : 'terminal'} /><span aria-live="polite">{copied ? t.copied : t.command}</span></button>
    </div>
    <ErrorText message={action.error} />
    {opener && <ConfirmDialog message={t.confirmRemove} confirm={t.removeConfirm} opener={opener} onClose={accepted => {
      setOpener(undefined)
      if (accepted) void action.run(() => runtime.library.remove('skill', skill.id))
    }} />}
  </li>
}

export function SkillsPage({ runtime }: { runtime: Runtime }) {
  const messages = useMessages()
  const t = messages.libraryMake
  const model = useLibrary(runtime)
  const [query, setQuery] = useState('')
  const [popular, setPopular] = useState(true)
  const [picked, setPicked] = useState('')
  const [adding, setAdding] = useState(false)
  const put = t.put.split('{path}')
  const addButton = useRef<HTMLButtonElement>(null)
  const group = model.groups.find(entry => entry.record.groupId === picked)
  const members = model.member && picked === MEMBERS_SCOPE
  const scope = group || members || picked === PUBLIC ? picked : ''
  const text = query.trim().toLocaleLowerCase()
  const skills = model.skills.filter(skill => (!scope || (scope === PUBLIC ? skill.groupId === undefined : skill.groupId === scope))
    && (!text || [skill.name, skill.description, model.titleOf(skill.projectId), model.threads.find(entry => entry.id === skill.threadId)?.title]
      .some(value => value?.toLocaleLowerCase().includes(text))))
  // Skills arrive newest first, so equal counts stay in that order.
  if (popular) skills.sort((a, b) => b.downloads - a.downloads)
  const waiting = group || members ? model.waiting.get(scope) ?? 0 : 0
  function closeAdding() {
    setAdding(false)
    addButton.current?.focus({ preventScroll: true })
  }
  return <>
    <ol class="library-steps" aria-label={t.steps}>
      <li>{t.choose}</li><li>{t.get}</li><li><span>{put[0]}<code>.claude/skills/</code>{put[1]}</span></li>
    </ol>
    <div class="library-skill-bar">
      <div class="search-field library-search"><Icon name="search" />
        <input type="search" aria-label={t.search} placeholder={t.search} value={query} onInput={event => setQuery(event.currentTarget.value)} /></div>
      <div class="library-switch" role="group" aria-label={t.sort}>
        <button type="button" aria-pressed={popular} onClick={() => setPopular(true)}>{t.popular}</button>
        <button type="button" aria-pressed={!popular} onClick={() => setPopular(false)}>{t.recent}</button>
      </div>
      <div class="library-add">
        {model.member ? <button ref={addButton} type="button" class="library-violet" aria-expanded={adding} onClick={() => adding ? closeAdding() : setAdding(true)}><Icon name="plus" />{t.add}</button>
          : <a class="button library-violet" href="#/new"><Icon name="plus" />{t.add}</a>}
        {adding && <AddSkill runtime={runtime} model={model} groupId={group?.record.groupId} onClose={closeAdding} />}
      </div>
    </div>
    <div class="library-scope-row">
      <div class="library-chips" data-tone="violet" role="group" aria-label={t.scope}>
        <button type="button" aria-pressed={!scope} onClick={() => setPicked('')}>{t.all}</button>
        <button type="button" aria-pressed={scope === PUBLIC} onClick={() => setPicked(PUBLIC)}>{t.open}</button>
        {model.member && <button type="button" aria-pressed={members} onClick={() => setPicked(MEMBERS_SCOPE)}><Icon name="lock" />{messages.visibility.members}</button>}
        {model.groups.map(({ record }) => <button key={record.groupId} type="button" aria-pressed={scope === record.groupId} onClick={() => setPicked(record.groupId)}>
          <Icon name="lock" />{record.name}</button>)}
        <a class="library-new-group" href="#/g/new" aria-label={t.newGroup} title={t.newGroup}><Icon name="plus" /></a>
      </div>
      {group && <div class="library-members"><span class="library-faces" role="img" aria-label={t.members(group.members.length)}>
        {group.members.slice(0, 5).map(did => {
          const profile = getProfile(did, runtime)
          return <Avatar key={did} cid={profile?.imageCid} legacyImage={profile?.legacyImage} />
        })}</span>
        <a href={group.owner === model.self ? `#/g/${scope}/edit` : `#/g/${scope}`}>{group.owner === model.self ? t.invite : t.groupPage}</a></div>}
    </div>
    {waiting > 0 && <p class="library-waiting" role="status"><Icon name="lock" />{messages.library.waiting(waiting)}</p>}
    {skills.length ? <ul class="library-skills">{skills.map(skill => <SkillCard key={skill.id} skill={skill} runtime={runtime} model={model} />)}</ul>
      : <EmptyState message={text ? messages.library.noMatch : t.noSkills} />}
  </>
}

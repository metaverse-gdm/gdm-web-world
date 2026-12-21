import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useMessages } from '../i18n'
import { validateWebsiteAddress, makeTitle } from '../lib/launcher/homeUrl'
import { homeStore } from '../lib/launcher/homeStore'
import type { HomeFolder, HomeItem, HomeState } from '../lib/launcher/homeStore'
import { isHomeUrl } from '../lib/launcher/workId'
import type { createLocalPreferences } from '../lib/localPreferences'
import { LIMITS, validId } from '../lib/wires'
import { ConfirmDialog, ErrorText } from './common'
import { HomeSettingsPanel } from './HomeSettings'
import { Icon } from './Icon'
import { DetailLink } from './WorkEntryCard'

/** The typed address as a URL a shortcut may open. */
function parseAddress(input: string) {
  const result = validateWebsiteAddress(input)
  if ('error' in result) return undefined
  return isHomeUrl(result.url.href) ? result.url : undefined
}

function AddressForm({ item, onClose }: { item?: HomeItem; onClose(): void }) {
  const t = useMessages()
  const [address, setAddress] = useState(item?.url ?? '')
  const [title, setTitle] = useState(item?.title ?? '')
  const [error, setError] = useState('')
  return <form class={item ? 'home-edit form-stack' : 'home-add form-stack'} noValidate
    aria-label={item ? t.home.editItem(item.title) : t.home.addTitle} onSubmit={event => {
      event.preventDefault()
      const url = parseAddress(address)
      if (!url) {
        setError(t.home.invalidAddress)
        return
      }
      const name = title.trim() || makeTitle(url.hostname)
      if (item) {
        if (!homeStore.update(item.id, { url: address === item.url ? item.url : url.href, title: name })) {
          setError(t.home.duplicate)
          return
        }
      } else {
        const count = homeStore.get().items.length
        homeStore.add({ url: url.href, title: name })
        if (homeStore.get().items.length === count) {
          setError(t.home.duplicate)
          return
        }
      }
      onClose()
    }}>
    <label>{t.home.address}
      <input name="address" inputMode="url" autoComplete="off" value={address} placeholder="https://" aria-invalid={!!error}
        onInput={event => { setAddress(event.currentTarget.value); setError('') }} />
    </label>
    <label>{t.home.name}
      <input name="title" value={title} maxLength={LIMITS.title} onInput={event => setTitle(event.currentTarget.value)} />
    </label>
    <ErrorText message={error} />
    {item ? <div class="actions">
      <button type="submit" class="primary">{t.home.save}</button>
      <button type="button" onClick={onClose}>{t.cancel}</button>
    </div> : <button type="submit" class="primary"><Icon name="plus" />{t.home.add}</button>}
  </form>
}

function FolderForm({ folder, onClose }: { folder?: HomeFolder; onClose?(): void }) {
  const t = useMessages()
  const [title, setTitle] = useState(folder?.title ?? '')
  return <form class="home-folder-form" onSubmit={event => {
    event.preventDefault()
    if (!title.trim()) return
    if (folder) homeStore.renameFolder(folder.id, title)
    else homeStore.createFolder(title)
    setTitle('')
    onClose?.()
  }}>
    <label>{t.home.folderName}
      <input value={title} maxLength={LIMITS.title} required onInput={event => setTitle(event.currentTarget.value)} />
    </label>
    <button type="submit" disabled={!title.trim()}>{folder ? t.home.save : t.home.createFolder}</button>
    {folder && <button type="button" onClick={onClose}>{t.cancel}</button>}
  </form>
}

type Row = HomeItem | HomeFolder

function Arrange({ items, folders }: HomeState) {
  const t = useMessages()
  const [editing, setEditing] = useState<string>()
  const [removing, setRemoving] = useState<{ entry: Row; opener: HTMLButtonElement }>()
  const list = useRef<HTMLDivElement>(null)
  const refocus = useRef<HTMLElement>()
  const editButton = useRef<HTMLButtonElement>()
  useLayoutEffect(() => {
    if (refocus.current?.isConnected) refocus.current.focus({ preventScroll: true })
    refocus.current = undefined
  }, [items, folders])
  useLayoutEffect(() => {
    if (editing) list.current?.querySelector<HTMLInputElement>('.home-row form input')?.focus()
  }, [editing])

  function row(entry: Row, index: number, siblings: Row[]) {
    const { id, title } = entry
    const item = 'url' in entry ? entry : undefined
    const key = `${item ? 'item' : 'folder'}:${id}`
    const move = (offset: number, button: HTMLButtonElement) => {
      const next = index + offset
      if (!siblings[next]) return
      refocus.current = button
      if (item) homeStore.move(id, next)
      else homeStore.moveFolder(id, next)
    }
    const close = () => {
      setEditing(undefined)
      editButton.current?.focus()
    }
    return <div class="home-row" key={key}>
      <div class="home-row-heading">
        <strong>{!item && <Icon name="folder" />}{title}</strong>
        <div class="home-row-actions">
          <button type="button" class="icon-button" aria-disabled={!index} aria-label={t.home.moveEarlier(title)}
            onClick={event => move(-1, event.currentTarget)}><Icon name="arrowLeft" /></button>
          <button type="button" class="icon-button" aria-disabled={index === siblings.length - 1} aria-label={t.home.moveLater(title)}
            onClick={event => move(1, event.currentTarget)}><Icon name="arrowRight" /></button>
          <button type="button" class="icon-button" aria-label={t.home.editItem(title)} aria-expanded={editing === key}
            onClick={event => {
              editButton.current = event.currentTarget
              setEditing(editing === key ? undefined : key)
            }}><Icon name="edit" /></button>
          <button type="button" class="icon-button danger" aria-label={t.home.removeItem(title)}
            onClick={event => setRemoving({ entry, opener: event.currentTarget })}><Icon name="trash" /></button>
        </div>
      </div>
      {item && <div class="home-destination">
        {folders.length > 0 && <select aria-label={t.home.moveTo(title)} value={item.folderId ?? ''}
          onChange={event => homeStore.moveToFolder(id, event.currentTarget.value || undefined)}>
          <option value="">{t.home.title}</option>
          {folders.map(folder => <option key={folder.id} value={folder.id}>{folder.title}</option>)}
        </select>}
        {item.workId && validId(item.workId) && <DetailLink projectId={item.workId} title={title} />}
      </div>}
      {editing === key && (item ? <AddressForm item={item} onClose={close} />
        : <FolderForm folder={entry} onClose={close} />)}
    </div>
  }
  return <div class="home-arrangement" ref={list}>
    <FolderForm />
    {folders.map(row)}
    {items.filter(item => !item.folderId).map(row)}
    {folders.flatMap(folder => items.filter(item => item.folderId === folder.id).map(row))}
    {removing && <ConfirmDialog message={'url' in removing.entry ? t.home.removeConfirm(removing.entry.title) : t.home.removeFolder(removing.entry.title)}
      confirm={t.remove} opener={removing.opener} onClose={accepted => {
        setRemoving(undefined)
        if (!accepted) return
        if ('url' in removing.entry) homeStore.remove(removing.entry.id)
        else homeStore.removeFolder(removing.entry.id)
      }} />}
  </div>
}

export function HomeDialog({ state, preferences, pending, opener, onClose }: {
  state: HomeState; preferences: ReturnType<typeof createLocalPreferences>; pending?: string; opener: HTMLElement; onClose(): void
}) {
  const t = useMessages()
  const [view, setView] = useState<'addToHome' | 'arrange' | 'settings'>('addToHome')
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => {
      element.close()
      if (opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [opener])
  useLayoutEffect(() => {
    const element = dialog.current!
    element.scrollTop = 0
    element.querySelector<HTMLElement>(view === 'addToHome' ? 'input' : 'h2')?.focus({ preventScroll: true })
  }, [view])

  return <dialog ref={dialog} class="confirm-dialog home-dialog" aria-labelledby="home-dialog-title"
    onCancel={event => {
      if (event.target !== event.currentTarget) return
      event.preventDefault()
      onClose()
    }}>
    <div class="home-dialog-heading">
      {view !== 'addToHome' && <button type="button" class="icon-button" aria-label={t.back}
        onClick={() => setView('addToHome')}><Icon name="back" /></button>}
      <h2 id="home-dialog-title" tabIndex={-1}>{t.home[view]}</h2>
      <button type="button" class="icon-button" aria-label={t.close} onClick={onClose}><Icon name="close" /></button>
    </div>
    {view === 'addToHome' && <>
      <AddressForm onClose={onClose} />
      <a class="button home-find" href="#/works"><Icon name="search" />{t.home.discover}<Icon name="arrowRight" /></a>
      <div class="home-dialog-options">
        <button class="home-arrange" type="button" onClick={() => setView('arrange')}><Icon name="folder" />{t.home.arrange}</button>
        <button class="home-settings-button" type="button" onClick={() => setView('settings')}><Icon name="settings" />{t.home.settings}</button>
      </div>
      {pending && <p class="muted home-favorites-pending" role="status">{pending}</p>}
    </>}
    {view === 'arrange' && <Arrange {...state} />}
    {view === 'settings' && <HomeSettingsPanel settings={state.settings} preferences={preferences} />}
  </dialog>
}

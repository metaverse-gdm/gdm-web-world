import { useContext, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useFavorites, useHomeState } from '../hooks/useHome'
import { documentLanguages, LanguageContext, useMessages } from '../i18n'
import { catalogTarget } from '../lib/launcher/catalogTarget'
import { migrateFavorites, pendingWorkFavorites } from '../lib/launcher/favoriteMigration'
import { validateWebsiteAddress, makeTitle, safeHostname } from '../lib/launcher/homeUrl'
import { finishOnboarding, homeStore, isDisplayableBackground, onboardingDone } from '../lib/launcher/homeStore'
import type { HomeItem } from '../lib/launcher/homeStore'
import { isHomeUrl } from '../lib/launcher/workId'
import { localizedProject } from '../lib/localizedProject'
import type { Runtime } from '../lib/runtime'
import { LIMITS, validId } from '../lib/wires'
import { ConfirmDialog, ErrorText } from './common'
import { HomeDiscover, HomeOnboarding } from './HomeDiscover'
import { HomeSettingsPanel } from './HomeSettings'
import { Icon } from './Icon'
import { DetailLink } from './WorkEntryCard'

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const firstLetter = (title: string) => graphemes.segment(title)[Symbol.iterator]().next().value?.segment.toUpperCase() ?? ''

/** The typed address as a URL a shortcut may open. */
function parseAddress(input: string) {
  const result = validateWebsiteAddress(input)
  if ('error' in result) return undefined
  return isHomeUrl(result.url.href) ? result.url : undefined
}

function AddForm() {
  const t = useMessages()
  const [address, setAddress] = useState('')
  const [title, setTitle] = useState('')
  const [error, setError] = useState('')
  return <form class="home-section home-add" noValidate aria-label={t.home.addTitle} onSubmit={event => {
    event.preventDefault()
    const url = parseAddress(address)
    if (!url) {
      setError(t.home.invalidAddress)
      return
    }
    const count = homeStore.get().items.length
    homeStore.add({ url: url.href, title: title.trim() || makeTitle(url.hostname) })
    if (homeStore.get().items.length === count) {
      setError(t.home.duplicate)
      return
    }
    setAddress('')
    setTitle('')
    setError('')
  }}>
    <label>{t.home.address}
      <input name="address" inputMode="url" autoComplete="off" value={address} placeholder="https://" aria-invalid={!!error}
        onInput={event => { setAddress(event.currentTarget.value); setError('') }} />
    </label>
    <label>{t.home.name}
      <input name="title" value={title} maxLength={LIMITS.title} onInput={event => setTitle(event.currentTarget.value)} />
    </label>
    <button type="submit" class="primary"><Icon name="plus" />{t.home.add}</button>
    <ErrorText message={error} />
  </form>
}

function EditForm({ item, shownTitle, onClose }: { item: HomeItem; shownTitle: string; onClose(): void }) {
  const t = useMessages()
  const [address, setAddress] = useState(item.url)
  const [title, setTitle] = useState(shownTitle)
  const [error, setError] = useState('')
  return <form class="home-edit" noValidate onSubmit={event => {
    event.preventDefault()
    const url = parseAddress(address)
    if (!url) {
      setError(t.home.invalidAddress)
      return
    }
    const typed = title.trim() || makeTitle(url.hostname)
    // Leaving a catalog title as shown keeps following the catalog.
    const name = typed === shownTitle && !item.customTitle ? item.title : typed
    if (homeStore.update(item.id, { url: address === item.url ? item.url : url.href, title: name })) onClose()
    else setError(t.home.duplicate)
  }}>
    <label>{t.home.address}
      <input name="address" inputMode="url" value={address} aria-invalid={!!error} onInput={event => setAddress(event.currentTarget.value)} />
    </label>
    <label>{t.home.name}
      <input name="title" value={title} maxLength={LIMITS.title} onInput={event => setTitle(event.currentTarget.value)} />
    </label>
    <ErrorText message={error} />
    <div class="actions">
      <button type="submit" class="primary">{t.home.save}</button>
      <button type="button" onClick={onClose}>{t.cancel}</button>
    </div>
  </form>
}

function Tiles({ items, runtime, arranging }: { items: HomeItem[]; runtime?: Runtime; arranging: boolean }) {
  const t = useMessages()
  const language = useContext(LanguageContext)
  const [editing, setEditing] = useState<string>()
  const [removing, setRemoving] = useState<{ item: HomeItem; title: string; opener: HTMLButtonElement }>()
  const [dragged, setDragged] = useState<string>()
  const list = useRef<HTMLUListElement>(null)
  // Reordering moves DOM nodes, which drops keyboard focus; put it back on the same control.
  const refocus = useRef<string>()
  useLayoutEffect(() => {
    if (!refocus.current) return
    // Compared as data: imported item IDs must not have to be safe inside a selector.
    const target = [...list.current?.querySelectorAll<HTMLElement>('[data-focus]') ?? []]
      .find(element => element.dataset.focus === refocus.current)
    target?.focus({ preventScroll: true })
    refocus.current = undefined
  }, [items])

  return <>
    <ul class="home-tiles" ref={list} aria-label={t.home.shortcuts}>
      {items.map((item, index) => {
        const project = item.workId ? runtime?.getCatalog().projects.get(item.workId) : undefined
        // Without the catalog, the stored last-known address and title still launch.
        const live = project && catalogTarget(project, language)
        const current = project && !item.customTitle ? localizedProject(project, language) : undefined
        const title = current?.title ?? item.title
        const move = (offset: -1 | 1) => {
          const next = index + offset
          if (next < 0 || next >= items.length) return
          refocus.current = `${item.id}:${offset}`
          homeStore.move(item.id, next)
        }
        return <li key={item.id} data-item={item.id} data-dragging={dragged === item.id} draggable={editing !== item.id}
          onDragStart={event => {
            setDragged(item.id)
            event.dataTransfer?.setData('text/plain', item.id)
          }}
          onDragEnd={() => setDragged(undefined)}
          onDragOver={event => { if (dragged) event.preventDefault() }}
          onDrop={event => {
            if (!dragged) return
            event.preventDefault()
            homeStore.move(dragged, index)
            setDragged(undefined)
          }}>
          <a class="home-tile" href={live?.url ?? item.url} target="_blank" rel="noopener noreferrer" draggable={false}>
            <span class="home-letter" aria-hidden="true">{firstLetter(title)}</span>
            <span class="home-tile-text">
              <span class="home-tile-title" lang={current?.lang && documentLanguages[current.lang]}>{title}</span>
              <span class="home-tile-host">{live ? safeHostname(live.url) : item.hostname}</span>
            </span>
            <span class="sr-only">{t.opensInNewTab}</span>
          </a>
          <div class="home-tile-actions">
            {/* Offered before the catalog loads too: the work page is where its creator is. */}
            {item.workId && validId(item.workId) && <DetailLink projectId={item.workId} title={title} />}
            {arranging && <>
              <button type="button" class="icon-button home-earlier" data-focus={`${item.id}:-1`} aria-disabled={index === 0}
                aria-label={t.home.moveEarlier(title)} onClick={() => move(-1)}><Icon name="arrowLeft" /></button>
              <button type="button" class="icon-button home-later" data-focus={`${item.id}:1`} aria-disabled={index === items.length - 1}
                aria-label={t.home.moveLater(title)} onClick={() => move(1)}><Icon name="arrowRight" /></button>
              <button type="button" class="icon-button home-edit-button" aria-label={t.home.editItem(title)}
                aria-expanded={editing === item.id} onClick={() => setEditing(editing === item.id ? undefined : item.id)}><Icon name="edit" /></button>
              <button type="button" class="icon-button danger home-remove" aria-label={t.home.removeItem(title)}
                onClick={event => setRemoving({ item, title, opener: event.currentTarget })}><Icon name="trash" /></button>
            </>}
          </div>
          {arranging && editing === item.id && <EditForm item={item} shownTitle={title} onClose={() => setEditing(undefined)} />}
        </li>
      })}
    </ul>
    {removing && <ConfirmDialog message={t.home.removeConfirm(removing.title)} confirm={t.remove} opener={removing.opener}
      onClose={accepted => {
        setRemoving(undefined)
        if (accepted) homeStore.remove(removing.item.id)
      }} />}
  </>
}

/** The personal start page. Everything here comes from this browser, so it works before (or without) the runtime. */
export function HomePage({ runtime, failed = false }: { runtime?: Runtime; failed?: boolean }) {
  const t = useMessages()
  const language = useContext(LanguageContext)
  const { items, settings } = useHomeState()
  const preferences = useFavorites()
  // Someone with favorites is not a first-time visitor: those are about to appear here.
  const [onboarding, setOnboarding] = useState(() => !onboardingDone() && !homeStore.get().items.length && !preferences.getFavorites().size)
  const [arranging, setArranging] = useState(false)
  const [configuring, setConfiguring] = useState(false)
  const background = isDisplayableBackground(settings.backgroundUrl) ? settings.backgroundUrl : ''
  useLayoutEffect(() => { migrateFavorites(preferences.getFavorites(), runtime?.getCatalog().projects, language) })
  // Shown with the runtime too: a catalog still loading from peers may not have the work yet.
  const pending = pendingWorkFavorites(preferences.getFavorites(), runtime?.getCatalog().projects)

  return <div class="home-page" data-tiles={settings.tileStyle} data-background={!!background}
    style={{
      ...(background ? { backgroundImage: `url(${JSON.stringify(background)})` } : {}),
      ...(settings.accentColor ? { '--home-accent': settings.accentColor } : {}),
    }}>
    <div class="home-heading">
      <h1>{t.home.title}</h1>
      <div class="actions">
        {items.length > 0 && <button type="button" class="home-arrange" aria-pressed={arranging}
          onClick={() => setArranging(!arranging)}><Icon name={arranging ? 'check' : 'edit'} />{arranging ? t.home.done : t.home.arrange}</button>}
        <button type="button" class="home-settings-button" aria-expanded={configuring} aria-controls="home-settings"
          onClick={() => setConfiguring(!configuring)}><Icon name="settings" />{t.home.settings}</button>
      </div>
    </div>
    <p class="home-note muted">{t.home.note}</p>
    {pending > 0 && <p class="muted home-favorites-pending" role="status">
      {failed ? t.home.favoritesFailed(pending) : t.home.favoritesPending(pending)}
    </p>}
    {configuring && <HomeSettingsPanel settings={settings} preferences={preferences} />}
    {onboarding && <HomeOnboarding onClose={() => {
      finishOnboarding()
      setOnboarding(false)
    }} />}
    {items.length > 0
      ? <Tiles items={items} runtime={runtime} arranging={arranging} />
      : !onboarding && !pending && <p class="home-section empty-state">{t.home.empty}</p>}
    <AddForm />
    <HomeDiscover runtime={runtime} />
  </div>
}

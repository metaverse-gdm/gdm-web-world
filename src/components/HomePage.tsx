import { useContext, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { TargetedDragEvent } from 'preact'
import { useFavorites, useHomeState } from '../hooks/useHome'
import { documentLanguages, LanguageContext, useMessages } from '../i18n'
import { findAppGuide } from '../lib/launcher/appGuide'
import { catalogDetailUrl, catalogTarget } from '../lib/launcher/catalogTarget'
import { migrateFavorites, pendingWorkFavorites } from '../lib/launcher/favoriteMigration'
import { homeStore, isDisplayableBackground } from '../lib/launcher/homeStore'
import type { HomeItem } from '../lib/launcher/homeStore'
import { localizedProject } from '../lib/localizedProject'
import type { Runtime } from '../lib/runtime'
import { validId } from '../lib/wires'
import { DetailLink } from './WorkEntryCard'
import { HomeDialog } from './HomeDialog'
import { Icon } from './Icon'
import { iconColor, LauncherIcon } from './LauncherIcon'

type Drag = { id: string; kind: 'item' | 'folder'; folderId?: string }

/** The personal start page works even before the catalog is available. */
export function HomePage({ runtime, failed = false }: { runtime?: Runtime; failed?: boolean }) {
  const t = useMessages()
  const language = useContext(LanguageContext)
  const state = useHomeState()
  const { items, folders, settings } = state
  const preferences = useFavorites()
  const [adding, setAdding] = useState<HTMLButtonElement>()
  const [open, setOpen] = useState<string>()
  const [dragged, setDragged] = useState<Drag>()
  const trigger = useRef<HTMLButtonElement>()
  const closeButton = useRef<HTMLButtonElement>(null)
  const background = isDisplayableBackground(settings.backgroundUrl) ? settings.backgroundUrl : ''
  const projects = runtime?.getCatalog().projects
  useLayoutEffect(() => { migrateFavorites(preferences.getFavorites(), projects, language) })
  const pending = pendingWorkFavorites(preferences.getFavorites(), projects)
  const folder = folders.find(entry => entry.id === open)
  useLayoutEffect(() => {
    if (!open) return
    closeButton.current?.focus({ preventScroll: true })
    closeButton.current?.closest('section')?.scrollIntoView({ block: 'nearest' })
  }, [open])
  function closeFolder() {
    setOpen(undefined)
    trigger.current?.focus()
  }

  const groups = new Map<string | undefined, HomeItem[]>()
  for (const item of items) {
    const group = groups.get(item.folderId) ?? []
    group.push(item)
    groups.set(item.folderId, group)
  }

  function dragHandlers(source: Drag, index: number) {
    return {
      draggable: true,
      'data-dragging': dragged?.kind === source.kind && dragged.id === source.id,
      onDragStart(event: TargetedDragEvent<HTMLLIElement>) {
        setDragged(source)
        event.dataTransfer?.setData('text/plain', source.id)
      },
      onDragEnd: () => setDragged(undefined),
      onDragOver(event: TargetedDragEvent<HTMLLIElement>) {
        if (dragged && (dragged.kind === 'item' || source.kind === 'folder')) event.preventDefault()
      },
      onDrop(event: TargetedDragEvent<HTMLLIElement>) {
        if (!dragged) return
        event.preventDefault()
        setDragged(undefined)
        if (source.kind === 'folder') {
          if (dragged.kind === 'folder') homeStore.moveFolder(dragged.id, index)
          else homeStore.moveToFolder(dragged.id, source.id)
        } else if (dragged.kind === 'item') {
          homeStore.moveToFolder(dragged.id, source.folderId, index)
        }
      },
    }
  }

  function tile(item: HomeItem, index: number) {
    const project = item.workId ? projects?.get(item.workId) : undefined
    const current = project && localizedProject(project, language)
    const title = current && !item.customTitle ? current.title : item.title
    const lang = !item.customTitle && current?.lang
    const url = (project && catalogTarget(project, language)?.url) || item.url
    const guide = findAppGuide(url)
    const detailId = validId(item.workId) && url === catalogDetailUrl(item.workId) ? item.workId : undefined
    const description = current?.summary || guide?.description?.[language] || guide?.firstRun[language] || item.hostname
    const content = <>
      <LauncherIcon title={title} url={url} projectId={item.workId} project={project} ai={guide?.ai} />
      <span class="home-tile-title" lang={lang ? documentLanguages[lang] : undefined}>{title}</span>
    </>
    return <li key={`item:${item.id}`} data-item={item.id} {...dragHandlers({ kind: 'item', id: item.id, folderId: item.folderId }, index)}>
      {detailId ? <DetailLink projectId={detailId} title={title} description={description} className="home-tile home-detail-link">
        {content}
      </DetailLink> : <a class="home-tile" href={url} title={description} target="_blank" rel="noopener noreferrer" draggable={false}>
        {content}<span class="sr-only">{t.opensInNewTab}</span>
      </a>}
    </li>
  }

  return <div class="home-page" data-tiles={settings.tileStyle} data-background={!!background}
    data-initial={!items.length && !folders.length} style={{
      ...(background ? { backgroundImage: `url(${JSON.stringify(background)})` } : {}),
      ...(settings.accentColor ? { '--home-accent': settings.accentColor } : {}),
    }}>
    <h1 class="sr-only">{t.home.title}</h1>
    <ul class="home-tiles" aria-label={t.home.shortcuts}>
      <li><a class="home-tile" href="#/" title={t.garden.nav.garden}>
        <span class="launcher-icon home-world"><Icon name="world" /></span>
        <span>{t.home.world}</span>
      </a></li>
      <li><a class="home-tile" href="#/plaza" title={t.plaza.enter}>
        <span class="launcher-icon home-plaza"><Icon name="plaza" /></span>
        <span>{t.plaza.title}</span>
      </a></li>
      <li><a class="home-tile" href="#/library" title={t.library.title}>
        <span class="launcher-icon home-library"><Icon name="book" /></span>
        <span>{t.library.title}</span>
      </a></li>
      {folders.map((entry, index) => <li key={`folder:${entry.id}`} {...dragHandlers({ kind: 'folder', id: entry.id }, index)}>
        <button type="button" class="home-tile home-folder" aria-label={`${t.home.folder} ${entry.title}`}
          aria-expanded={open === entry.id} aria-controls={open === entry.id ? 'home-folder-panel' : undefined}
          onClick={event => {
            trigger.current = event.currentTarget
            setOpen(open === entry.id ? undefined : entry.id)
          }}>
          <span class="launcher-icon folder-icon" aria-hidden="true">
            {groups.get(entry.id)?.slice(0, 4).map(item =>
              <span key={item.id} style={{ backgroundColor: iconColor(item.url, item.workId) }} />)}
          </span>
          <span>{entry.title}</span>
        </button>
      </li>)}
      {groups.get(undefined)?.map(tile)}
      <li onDragOver={event => { if (dragged?.kind === 'item') event.preventDefault() }}
        onDrop={event => {
          if (dragged?.kind !== 'item') return
          event.preventDefault()
          if (dragged.folderId) homeStore.moveToFolder(dragged.id)
          else homeStore.move(dragged.id, items.length)
          setDragged(undefined)
        }}>
        <button type="button" class="home-tile home-add-button" aria-haspopup="dialog" aria-label={t.home.addToHome}
          onClick={event => setAdding(event.currentTarget)}>
          <span class="launcher-icon home-plus"><Icon name="plus" /></span>
          <span>{t.home.add}</span>
        </button>
      </li>
    </ul>
    {folder && <section id="home-folder-panel" class="home-folder-panel" aria-labelledby="home-folder-title"
      onKeyDown={event => { if (event.key === 'Escape') closeFolder() }}>
      <div class="home-dialog-heading">
        <h2 id="home-folder-title">{folder.title}</h2>
        <button type="button" ref={closeButton} class="icon-button" aria-label={t.home.closeFolder} onClick={closeFolder}>
          <Icon name="close" />
        </button>
      </div>
      <ul class="home-tiles" aria-labelledby="home-folder-title">{groups.get(folder.id)?.map(tile)}</ul>
    </section>}
    {adding && <HomeDialog state={state} preferences={preferences} opener={adding} onClose={() => setAdding(undefined)}
      pending={pending ? failed ? t.home.favoritesFailed(pending) : t.home.favoritesPending(pending) : undefined} />}
  </div>
}

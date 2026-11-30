import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { createRuntime } from './lib/runtime'
import type { Runtime } from './lib/runtime'
import type { NetworkView } from './lib/network'
import { createLocalPreferences } from './lib/localPreferences'
import { createBgmController } from './lib/bgm'
import type { ProjectRecord } from './lib/wires'
import { isHttpUrl, personId } from './lib/wires'
import { isCatalogRoute, useHashRoute } from './hooks/useHashRoute'
import { BackLink, CopyDid, EmptyState, ErrorText, PersonName } from './components/common'
import { CatalogPage } from './components/Catalog'
import { PersonPage } from './components/PersonPage'
import { TagPage } from './components/TagPage'
import { GroupForm, GroupPage, GroupsPage } from './components/Groups'
import { ProjectDialog } from './components/ProjectDialog'
import { ApprovalPrompt, ProjectForm } from './components/ProjectForm'
import { AdminPage } from './components/Admin'
import { SettingsPage } from './components/Settings'
import { McpWriteDialog } from './components/McpWriteDialog'
import { Icon } from './components/Icon'
import { SoundToggle } from './components/SoundToggle'
import type { SoundControl } from './components/SoundToggle'
import { LanguageSwitcher } from './components/LanguageSwitcher'
import { ToastProvider } from './components/Toast'
import { ConnectionNotice } from './components/ConnectionNotice'
import { getInitialLanguage, LanguageContext, persistLanguage, useMessages } from './i18n'
import type { Language } from './i18n'
import { getTheme, setTheme, subscribeTheme } from './theme'

function Header({ runtime, page, lang, setLang, sound }: {
  runtime?: Runtime; page: string; lang: Language; setLang(language: Language): void; sound: SoundControl
}) {
  const t = useMessages()
  const [theme, updateTheme] = useState(getTheme)
  const [initialShowConnectionStatus] = useState(() => createLocalPreferences().get().showConnectionStatus?.value ?? false)
  const showConnectionStatus = runtime ? runtime.preferences.get().showConnectionStatus?.value ?? false : initialShowConnectionStatus
  useLayoutEffect(() => subscribeTheme(updateTheme), [])
  const themeLabel = theme === 'dark' ? t.light : t.dark
  const network: NetworkView = runtime?.getNetwork() ?? { status: 'joining', peers: 0 }
  const statusLabel = `${t[network.status]} · ${t.peers(network.peers)}`
  const self = runtime?.getSelf()
  const role = self && runtime?.getCatalog().roles.get(self.id)
  const name = self && runtime?.displayNameFor(self.id)
  const groups = runtime?.getCatalog().groups
  const invitations = self && groups ? [...groups.values()].filter(group => group.invited.includes(self.id)).length : 0
  const groupsLabel = invitations ? `${t.groups.title} · ${t.groups.invitations} ${invitations}` : t.groups.title

  return <header class="site-header">
    <div class="site-shell header-inner">
      <a class="site-brand" href="#/" aria-current={page === 'catalog' ? 'page' : undefined}>
        <img src={`${import.meta.env.BASE_URL}brand-icon-32.png`} width="32" height="32" alt="" />GDM World
      </a>
      <div class="header-controls">
        <LanguageSwitcher value={lang} label={t.language} onChange={setLang} />
        <div class="header-icon-controls">
          <button class="icon-button theme-toggle" type="button" aria-label={themeLabel} data-tooltip={themeLabel}
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}><Icon name={theme === 'dark' ? 'sun' : 'moon'} /></button>
          <SoundToggle {...sound} />
        </div>
      </div>
      <div class="app-controls">
        {showConnectionStatus && <span class="network" role="status" data-status={network.status} data-tooltip={statusLabel}>
          <span class="status-dot" aria-hidden="true" /><span aria-hidden="true">{network.peers}</span><span class="sr-only">{statusLabel}</span>
        </span>}
        {self && (name || role
        ? <PersonName did={self.id} name={name} avatarCid={runtime?.avatarFor(self.id)} links={runtime?.linksFor(self.id)} delegated={!!self.delegation} />
          : <CopyDid did={self.id} delegated={!!self.delegation} compact />)}
        <nav class="app-nav" aria-label={t.navigation}>
          <a class="icon-button" href="#/favorites" aria-current={page === 'favorites' ? 'page' : undefined}
            aria-label={t.favorites} data-tooltip={t.favorites}><Icon name="bookmark" /></a>
          <a class="icon-button nav-groups" href="#/groups" aria-current={page.startsWith('group') ? 'page' : undefined}
            aria-label={groupsLabel} data-tooltip={groupsLabel}><Icon name="users" />{invitations > 0 && <span class="nav-dot" aria-hidden="true" />}</a>
          {role && <a class="icon-button" href="#/new" aria-current={page === 'new' ? 'page' : undefined}
            aria-label={t.newProject} data-tooltip={t.newProject}><Icon name="plus" /></a>}
          {role === 'admin' && <a class="icon-button" href="#/admin" aria-current={page === 'admin' ? 'page' : undefined}
            aria-label={t.admin} data-tooltip={t.admin}><Icon name="shield" /></a>}
          <a class="icon-button" href="#/settings" aria-current={page === 'settings' ? 'page' : undefined}
            aria-label={t.settings} data-tooltip={t.settings}><Icon name="settings" /></a>
        </nav>
      </div>
    </div>
  </header>
}

function AppShell({ route, runtime, failed, lang, setLang }: {
  route: ReturnType<typeof useHashRoute>; runtime?: Runtime; failed: boolean; lang: Language; setLang(language: Language): void
}) {
  const t = useMessages()
  const [soundPreferences] = useState(createLocalPreferences)
  const [soundEnabled, setSoundEnabled] = useState(() => soundPreferences.get().soundEnabled?.value ?? true)
  const [soundPulse, setSoundPulse] = useState(false)
  const bgm = useRef<ReturnType<typeof createBgmController>>()
  useLayoutEffect(() => {
    const off = soundPreferences.subscribe(() => setSoundEnabled(soundPreferences.get().soundEnabled?.value ?? true))
    const unwatch = soundPreferences.watchSound()
    let timer: ReturnType<typeof setTimeout> | undefined
    const controller = createBgmController(() => {
      if (!soundPreferences.markBgmHintShown()) return
      setSoundPulse(true)
      timer = setTimeout(() => setSoundPulse(false), 2000)
    })
    bgm.current = controller
    return () => { off(); unwatch(); clearTimeout(timer); controller.dispose(); bgm.current = undefined }
  }, [soundPreferences])
  const catalogRoute = isCatalogRoute(route)
  // A project opened from a person, group or tag page keeps that page behind the dialog.
  const ownBackground = route.page === 'favorites' ? 'favorites:' : route.page === 'person' || route.page === 'group' || route.page === 'tag' ? `${route.page}:${route.id}` : undefined
  const [savedBackground, setSavedBackground] = useState(ownBackground)
  const background = ownBackground ?? (route.page === 'detail' ? savedBackground : undefined)
  if (background !== savedBackground) setSavedBackground(background)
  const separator = background?.indexOf(':') ?? -1
  const backgroundPage = background?.slice(0, separator)
  const backgroundId = background?.slice(separator + 1) ?? ''
  const routeKey = catalogRoute ? background ?? 'catalog' : `${route.page}:${route.id ?? ''}`
  const detailId = route.page === 'detail' ? route.id : undefined
  const [modalId, setModalId] = useState(detailId)
  // Keep the dialog mounted when Back reveals the catalog, until its exit animation finishes.
  const previousRoute = useRef(routeKey)
  const nextModalId = catalogRoute ? detailId ?? (previousRoute.current === routeKey ? modalId : undefined) : undefined
  if (modalId !== nextModalId) setModalId(nextModalId)
  const removeModal = useCallback(() => setModalId(undefined), [])
  const main = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (previousRoute.current === routeKey) return
    previousRoute.current = routeKey
    main.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [routeKey])
  let content: ComponentChildren
  let canRequest = false
  let project: ProjectRecord | undefined
  const mcpApproval = runtime?.mcp.getApproval()
  if (failed) content = <ErrorText message={t.startupError} />
  else if (!runtime) content = <p class="loading" role="status">{t.loading}</p>
  else {
    const catalog = runtime.getCatalog()
    const self = runtime.getSelf()
    const role = catalog.roles.get(self.id)
    const projectId = nextModalId ?? route.id
    if (projectId) project = catalog.projects.get(projectId)
    canRequest = !role
    const denied = <EmptyState message={t.denied}><BackLink /></EmptyState>
    switch (route.page) {
      case 'person':
      case 'group':
      case 'tag':
      case 'favorites':
      case 'catalog':
      case 'detail': content = backgroundPage === 'person'
        ? <PersonPage did={backgroundId} runtime={runtime} impressionsActive={!nextModalId} />
        : backgroundPage === 'group'
          ? <GroupPage groupId={backgroundId} runtime={runtime} impressionsActive={!nextModalId} />
          : backgroundPage === 'tag'
            ? <TagPage tag={backgroundId} runtime={runtime} impressionsActive={!nextModalId} />
            : backgroundPage === 'favorites'
              ? <CatalogPage runtime={runtime} projects={new Map([...catalog.projects].filter(([id]) => runtime.preferences.getFavorites().has(id)))}
                displayNameFor={runtime.displayNameFor} avatarFor={runtime.avatarFor} groupFor={runtime.groupFor}
                trackProject={runtime.trackProject} impressionsActive={!nextModalId} label={t.favorites} emptyMessage={t.noFavorites} />
              : <CatalogPage runtime={runtime} projects={catalog.projects} displayNameFor={runtime.displayNameFor} avatarFor={runtime.avatarFor} groupFor={runtime.groupFor}
                trackProject={runtime.trackProject} impressionsActive={!nextModalId} />; break
      case 'groups': content = <GroupsPage runtime={runtime} />; break
      case 'group-new': content = role ? <GroupForm runtime={runtime} />
        : <EmptyState message={t.groups.needsMember}><BackLink href="#/groups" label={t.groups.all} /></EmptyState>; break
      case 'group-edit': {
        const group = catalog.groups.get(route.id)
        content = role && group?.owner === self.id ? <GroupForm key={route.id} runtime={runtime} group={group} /> : denied
        break
      }
      case 'new': content = role ? <ProjectForm runtime={runtime} /> : <ApprovalPrompt runtime={runtime} />; break
      case 'edit': content = role && project && personId(project) === self.id
        ? <ProjectForm runtime={runtime} project={project} /> : denied; break
      case 'admin': content = role === 'admin' ? <AdminPage runtime={runtime} /> : denied; break
      case 'settings': content = <SettingsPage runtime={runtime} />; break
      default: content = denied
    }
  }
  // Tie playback to the route, not the exit animation of the native dialog.
  const bgmUrl = detailId && project?.projectId === detailId && isHttpUrl(project.bgmUrl) ? project.bgmUrl : undefined
  useLayoutEffect(() => { bgm.current?.set(bgmUrl, soundEnabled) }, [bgmUrl, soundEnabled])
  const sound: SoundControl = { enabled: soundEnabled, pulse: soundPulse, toggle() {
    const enabled = !soundEnabled
    soundPreferences.setSoundEnabled(enabled)
    // Start in the actual click handler when a browser requires a gesture.
    bgm.current?.set(bgmUrl, enabled)
  } }
  return <ToastProvider connectionNotice={<ConnectionNotice status={runtime?.getNetwork().status} failed={failed} />}>
    <a class="skip-link" href="#main-content" onClick={event => {
      event.preventDefault()
      main.current?.focus({ preventScroll: true })
      main.current?.scrollIntoView({ block: 'start' })
    }}>{t.skip}</a>
    <Header runtime={runtime} page={route.page} lang={lang} setLang={setLang} sound={sound} />
    <main id="main-content" tabIndex={-1} class="site-shell" ref={main}>
      <div class="route-view" key={routeKey}>{content}</div>
    </main>
    {nextModalId && <ProjectDialog key={nextModalId} projectId={nextModalId} active={!!detailId}
      project={project} runtime={runtime} failed={failed} onExit={removeModal} sound={project?.bgmUrl ? sound : undefined} />}
    {mcpApproval && <McpWriteDialog key={mcpApproval.approvalId} approval={mcpApproval}
      onClose={accepted => runtime?.mcp.decide(mcpApproval, accepted)} />}
    <footer class="site-shell site-footer">
      <span>© GDM World</span>
      <ul class="footer-links">
        {canRequest && route.page !== 'new' && <li><a href="#/new">{t.requestAccess}</a></li>}
        <li><a href="https://github.com/metaverse-gdm/gdm-web-world" target="_blank" rel="noopener noreferrer">GitHub<span class="sr-only">{t.opensInNewTab}</span></a></li>
      </ul>
    </footer>
  </ToastProvider>
}

export function App() {
  const route = useHashRoute()
  const [lang, setLang] = useState(getInitialLanguage)
  const [runtime, setRuntime] = useState<Runtime>()
  const [failed, setFailed] = useState(false)
  const [, refresh] = useState(0)
  useLayoutEffect(() => { persistLanguage(lang) }, [lang])
  useEffect(() => {
    const ready = requestAnimationFrame(() => { document.documentElement.dataset.ready = '' })
    return () => cancelAnimationFrame(ready)
  }, [])
  useEffect(() => {
    let active = true
    let stop: (() => void) | undefined
    void createRuntime().then(next => {
      if (!active) { next.dispose(); return }
      const unsubscribe = next.subscribe(() => refresh(value => value + 1))
      stop = () => { unsubscribe(); next.dispose() }
      setRuntime(next)
    }).catch(reason => {
      console.error('app startup', reason)
      if (active) setFailed(true)
    })
    return () => { active = false; stop?.() }
  }, [])

  return <LanguageContext.Provider value={lang}>
    <AppShell route={route} runtime={runtime} failed={failed} lang={lang} setLang={setLang} />
  </LanguageContext.Provider>
}

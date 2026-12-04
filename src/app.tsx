import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { SharedIdentityUnavailableError } from './crypto/didIdentity'
import { createRuntime } from './lib/runtime'
import type { Runtime } from './lib/runtime'
import { getDisplayName, getProfile, subscribeProfiles } from './lib/identity'
import type { NetworkView } from './lib/network'
import { createLocalPreferences } from './lib/localPreferences'
import { createBgmController } from './lib/bgm'
import { localizedProject } from './lib/localizedProject'
import type { ProjectRecord } from './lib/wires'
import { isHttpUrl, personId } from './lib/wires'
import { isCatalogRoute, personHref, useHashRoute, WORKS_SAMPLE_HEADING_ID } from './hooks/useHashRoute'
import { BackLink, CopyDid, EmptyState, ErrorText } from './components/common'
import { Avatar } from './components/Avatar'
import { InfoHint } from './components/InfoHint'
import { ProfileLinks } from './components/ProfileLinks'
import { StatusDialog, StatusMenuButton } from './components/MemberStatus'
import { CatalogPage } from './components/Catalog'
import { CatalogLoading } from './components/EmptyCatalog'
import { FeaturedApps } from './components/FeaturedApps'
import { GardenPage } from './components/GardenPage'
import { PlazaPage } from './components/PlazaPage'
import { PeopleDirectory } from './components/PeoplePage'
import { PersonPage } from './components/PersonPage'
import { TagPage } from './components/TagPage'
import { GroupForm, GroupPage } from './components/Groups'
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

function PrimaryNav({ page, mobile = false }: { page: string; mobile?: boolean }) {
  const t = useMessages()
  const people = page === 'people' || page === 'person' || page.startsWith('group')
  const works = page === 'catalog' || page === 'tag' || page === 'detail' || page === 'favorites' || page === 'new' || page === 'edit'
  return <nav class={`primary-nav${mobile ? ' primary-nav--mobile' : ''}`} aria-label={t.navigation}>
    <a href="#/" aria-current={page === 'garden' || page === 'plaza' ? 'page' : undefined}><Icon name="garden" />{t.garden.nav.garden}</a>
    <a href="#/works" aria-current={works ? 'page' : undefined}><Icon name="gamepad" />{t.garden.nav.works}</a>
    <a href="#/people" aria-current={people ? 'page' : undefined}><Icon name="users" />{t.garden.nav.people}</a>
  </nav>
}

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
  const profile = self && runtime && getProfile(self.id, runtime)
  const name = self && runtime && getDisplayName(self.id, runtime)
  const groups = runtime?.getCatalog().groups
  const invitations = self && groups ? [...groups.values()].filter(group => group.invited.includes(self.id)).length : 0
  const groupsLabel = invitations ? `${t.groups.title} · ${t.groups.invitations} ${invitations}` : t.groups.title
  const [menuOpen, setMenuOpen] = useState(false)
  const [statusOpen, setStatusOpen] = useState(false)
  const menuId = useId()
  const menuRoot = useRef<HTMLDivElement>(null)
  const menuTrigger = useRef<HTMLButtonElement>(null)
  const menuPanel = useRef<HTMLDivElement>(null)
  const menuLabel = invitations ? `${t.accountMenu} · ${t.groups.invitations} ${invitations}` : t.accountMenu
  useLayoutEffect(() => {
    if (!menuOpen) return
    menuPanel.current?.querySelector<HTMLElement>('a, button')?.focus({ preventScroll: true })
    function dismissOutside(event: MouseEvent) {
      if (!(event.target instanceof Node) || menuRoot.current?.contains(event.target)) return
      if (menuPanel.current?.contains(document.activeElement) || document.activeElement === document.body) {
        menuTrigger.current?.focus({ preventScroll: true })
      }
      setMenuOpen(false)
    }
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      menuTrigger.current?.focus({ preventScroll: true })
      setMenuOpen(false)
    }
    const dismissOnRoute = () => setMenuOpen(false)
    document.addEventListener('click', dismissOutside, true)
    document.addEventListener('keydown', dismissOnEscape)
    window.addEventListener('hashchange', dismissOnRoute)
    return () => {
      document.removeEventListener('click', dismissOutside, true)
      document.removeEventListener('keydown', dismissOnEscape)
      window.removeEventListener('hashchange', dismissOnRoute)
    }
  }, [menuOpen])
  const closeForNavigation = () => {
    menuTrigger.current?.focus({ preventScroll: true })
    setMenuOpen(false)
  }

  return <header class="site-header">
    <div class="site-shell header-inner">
      <a class="site-brand" href="#/" aria-current={page === 'garden' ? 'page' : undefined}>
        <img src={`${import.meta.env.BASE_URL}brand-icon-32.png`} width="32" height="32" alt="" />GDM World
      </a>
      <PrimaryNav page={page} />
      <div class="app-controls">
        {role && <a class="icon-button" href="#/new" aria-current={page === 'new' ? 'page' : undefined}
          aria-label={t.newProject} data-tooltip={t.newProject}><Icon name="plus" /></a>}
        <a class="icon-button header-favorites" href="#/favorites" aria-current={page === 'favorites' ? 'page' : undefined}
            aria-label={t.favorites} data-tooltip={t.favorites}><Icon name="bookmark" /></a>
        <div class="header-account" ref={menuRoot} onFocusOut={event => {
          if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false)
        }}>
          <button ref={menuTrigger} class="icon-button header-avatar" type="button" aria-label={menuLabel}
            aria-expanded={menuOpen} aria-controls={menuId} data-pulse={sound.pulse && !menuOpen}
            onClick={() => {
              menuTrigger.current?.focus({ preventScroll: true })
              setMenuOpen(!menuOpen)
            }}>
            <Avatar cid={profile?.imageCid} legacyImage={profile?.legacyImage} />{invitations > 0 && <span class="nav-dot" aria-hidden="true" />}
          </button>
          <div ref={menuPanel} id={menuId} class="header-menu" hidden={!menuOpen}>
            {self && <div class="header-menu-profile">
              <a class="header-menu-action header-profile-link" href={personHref(self.id)} onClick={closeForNavigation}>
                <Avatar cid={profile?.imageCid} legacyImage={profile?.legacyImage} large /><span><bdi>{name ?? t.personPage}</bdi>{name && <small>{t.personPage}</small>}</span>
              </a>
              <div class="settings-identity">
                <span class="field-label">DID<InfoHint label={t.didHelp}>{t.didHint}</InfoHint></span>
                <CopyDid did={self.id} compact />
              </div>
              {(name || role) && <ProfileLinks links={profile?.links} compact />}
              {role && runtime && <StatusMenuButton did={self.id} runtime={runtime} onOpen={() => {
                setMenuOpen(false)
                setStatusOpen(true)
              }} />}
            </div>}
            <div class="header-menu-preferences">
              <LanguageSwitcher value={lang} label={t.language} onChange={setLang} />
              <button class="header-menu-action theme-toggle" type="button" aria-label={themeLabel}
                onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
                <Icon name={theme === 'dark' ? 'sun' : 'moon'} />{themeLabel}
              </button>
              <SoundToggle {...sound} showLabel />
            </div>
            <nav class="header-menu-links" aria-label={t.navigation}>
              <a class="header-menu-action menu-favorites" href="#/favorites" aria-current={page === 'favorites' ? 'page' : undefined}
                onClick={closeForNavigation}><Icon name="bookmark" />{t.favorites}</a>
              <a class="header-menu-action nav-groups" href="#/groups" aria-current={page.startsWith('group') ? 'page' : undefined}
                aria-label={groupsLabel} onClick={closeForNavigation}><Icon name="users" />{t.groups.title}{invitations > 0 && <span class="nav-dot" aria-hidden="true" />}</a>
              {role === 'admin' && <a class="header-menu-action" href="#/admin" aria-current={page === 'admin' ? 'page' : undefined}
                onClick={closeForNavigation}><Icon name="shield" />{t.admin}</a>}
              <a class="header-menu-action" href="#/settings" aria-current={page === 'settings' ? 'page' : undefined}
                onClick={closeForNavigation}><Icon name="settings" />{t.settings}</a>
            </nav>
            {showConnectionStatus && <span class="network" role="status" data-status={network.status}>
              <span class="status-dot" aria-hidden="true" />{statusLabel}
            </span>}
          </div>
        </div>
      </div>
    </div>
    {statusOpen && role && runtime && <StatusDialog runtime={runtime} opener={menuTrigger.current ?? undefined}
      onClose={() => setStatusOpen(false)} />}
  </header>
}

function AppShell({ navigation, runtime, startupFailure, retryIdentity, lang, setLang }: {
  navigation: ReturnType<typeof useHashRoute>; runtime?: Runtime; startupFailure?: 'identity' | 'other';
  retryIdentity(): void; lang: Language; setLang(language: Language): void
}) {
  const { route, betweenGardenAndPlaza } = navigation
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
  // Keep the originating project grid mounted behind the dialog, including the garden.
  const ownBackground = route.page === 'garden' || route.page === 'favorites' ? `${route.page}:`
    : route.page === 'catalog' ? `catalog:${'search' in route ? route.search : ''}`
      : route.page === 'person' || route.page === 'group' || route.page === 'tag' ? `${route.page}:${route.id}` : undefined
  const [savedBackground, setSavedBackground] = useState(ownBackground)
  const background = ownBackground ?? (route.page === 'detail' ? savedBackground : undefined)
  if (background !== savedBackground) setSavedBackground(background)
  const separator = background?.indexOf(':') ?? -1
  const backgroundPage = background?.slice(0, separator)
  const backgroundId = background?.slice(separator + 1) ?? ''
  const routeKey = catalogRoute ? background ?? 'catalog:' : `${route.page}:${route.id ?? ''}`
  const directoryRoute = route.page === 'people' || route.page === 'groups'
  const navPage = route.page === 'detail' ? backgroundPage ?? 'catalog' : route.page
  const detailId = route.page === 'detail' ? route.id : undefined
  const [modalId, setModalId] = useState(detailId)
  // Keep the dialog mounted when Back reveals the catalog, until its exit animation finishes.
  const previousRoute = useRef(routeKey)
  const nextModalId = catalogRoute ? detailId ?? (previousRoute.current === routeKey ? modalId : undefined) : undefined
  if (modalId !== nextModalId) setModalId(nextModalId)
  const removeModal = useCallback(() => setModalId(undefined), [])
  const main = useRef<HTMLElement>(null)
  let pageTitle: string | undefined
  switch (route.page) {
    case 'garden': pageTitle = t.garden.nav.garden; break
    case 'plaza': pageTitle = t.plaza.title; break
    case 'catalog': pageTitle = t.garden.nav.works; break
    case 'detail':
    case 'edit': {
      const work = runtime?.getCatalog().projects.get(route.id)
      const name = work && localizedProject(work, lang).title
      pageTitle = route.page === 'edit' ? (name ? `${t.edit} · ${name}` : t.edit) : (name || t.garden.nav.works)
      break
    }
    case 'tag': pageTitle = t.tagProjects(route.id); break
    case 'people': pageTitle = t.garden.nav.people; break
    case 'person': pageTitle = (runtime && getDisplayName(route.id, runtime)) || t.personPage; break
    case 'group': pageTitle = runtime?.getCatalog().groups.get(route.id)?.record.name || t.groups.title; break
    case 'groups': pageTitle = t.groups.title; break
    case 'group-new': pageTitle = t.groups.create; break
    case 'group-edit': pageTitle = t.groups.edit; break
    case 'favorites': pageTitle = t.favorites; break
    case 'new': pageTitle = t.newProject; break
    case 'admin': pageTitle = t.admin; break
    case 'settings': pageTitle = t.settings; break
  }
  useLayoutEffect(() => {
    document.title = pageTitle ? `${pageTitle} – GDM World` : 'GDM World'
  }, [pageTitle])
  useLayoutEffect(() => {
    if (previousRoute.current === routeKey) return
    previousRoute.current = routeKey
    main.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [routeKey])
  const featuredAppId = route.page === 'garden' ? route.featuredAppId : undefined
  useLayoutEffect(() => {
    if (!featuredAppId) return
    const card = main.current?.querySelector(`[data-featured-app="${featuredAppId}"]`)
    card?.querySelector('a')?.focus({ preventScroll: true })
    card?.scrollIntoView({ block: 'start' })
  }, [featuredAppId, runtime])
  let content: ComponentChildren
  let canRequest = false
  let project: ProjectRecord | undefined
  const mcpApproval = runtime?.mcp.getApproval()
  if (startupFailure === 'identity') content = <div class="loading">
    <ErrorText message={t.sharedIdentityUnavailable} />
    <button type="button" onClick={retryIdentity}>{t.connectionNotice.retry}</button>
  </div>
  else if (startupFailure) content = <ErrorText message={t.startupError} />
  else if (!runtime) content = <div class="loading">
    {route.page === 'garden' && <div class="loading-intro">
      <p>{t.loadingIntro}</p>
      <div class="actions">
        <a class="button" href="#/works">{t.exploreWorks}</a>
        <button type="button" onClick={() => {
          const heading = document.getElementById('garden-tc-apps')
          heading?.focus({ preventScroll: true })
          heading?.scrollIntoView({ block: 'start' })
        }}>{t.tryTcApp}</button>
      </div>
    </div>}
    {(route.page === 'garden' || route.page === 'catalog' || route.page === 'tag') && <FeaturedApps showTaskShortcuts={route.page === 'garden'} headingId={route.page === 'garden' ? 'garden-tc-apps' : route.page === 'catalog' ? WORKS_SAMPLE_HEADING_ID : undefined} />}
    {route.page === 'garden' || route.page === 'catalog'
      ? <CatalogLoading startup offerSample={route.page === 'catalog'} retry={() => window.location.reload()} />
      : <p role="status">{t.loading}</p>}
  </div>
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
      case 'garden':
      case 'catalog':
      case 'detail': content = backgroundPage === 'person'
        ? <PersonPage did={backgroundId} runtime={runtime} impressionsActive={!nextModalId} />
        : backgroundPage === 'group'
          ? <GroupPage groupId={backgroundId} runtime={runtime} impressionsActive={!nextModalId} />
          : backgroundPage === 'tag'
            ? <TagPage tag={backgroundId} runtime={runtime} impressionsActive={!nextModalId} />
            : backgroundPage === 'favorites'
              ? <CatalogPage runtime={runtime} projects={new Map([...catalog.projects].filter(([id]) => runtime.preferences.getFavorites().has(id)))}
                groupFor={runtime.groupFor}
                trackProject={runtime.trackProject} impressionsActive={!nextModalId} label={t.favorites} emptyMessage={t.noFavorites} />
              : backgroundPage === 'garden' ? <GardenPage runtime={runtime} impressionsActive={!nextModalId} />
                : <CatalogPage publicCatalog runtime={runtime} projects={catalog.projects} groupFor={runtime.groupFor}
                  initialSearch={backgroundPage === 'catalog' ? backgroundId : undefined}
                  trackProject={runtime.trackProject} impressionsActive={!nextModalId} />; break
      case 'plaza': content = <PlazaPage runtime={runtime} />; break
      case 'people':
      case 'groups': content = <PeopleDirectory runtime={runtime} groups={route.page === 'groups'} />; break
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
  const openedProjectId = project?.projectId === detailId ? detailId : undefined
  useLayoutEffect(() => {
    if (openedProjectId) runtime?.preferences.rememberProject(openedProjectId)
  }, [runtime, openedProjectId])
  // Tie playback to the route, not the exit animation of the native dialog.
  const bgmUrl = detailId && project?.projectId === detailId && isHttpUrl(project.bgmUrl) ? project.bgmUrl : undefined
  useLayoutEffect(() => { bgm.current?.set(bgmUrl, soundEnabled) }, [bgmUrl, soundEnabled])
  const sound: SoundControl = { enabled: soundEnabled, pulse: soundPulse, toggle() {
    const enabled = !soundEnabled
    soundPreferences.setSoundEnabled(enabled)
    // Start in the actual click handler when a browser requires a gesture.
    bgm.current?.set(bgmUrl, enabled)
  } }
  return <ToastProvider connectionNotice={<ConnectionNotice status={runtime?.getNetwork().status} failed={startupFailure === 'other'} />}>
    <a class="skip-link" href="#main-content" onClick={event => {
      event.preventDefault()
      main.current?.focus({ preventScroll: true })
      main.current?.scrollIntoView({ block: 'start' })
    }}>{t.skip}</a>
    <Header runtime={runtime} page={navPage} lang={lang} setLang={setLang} sound={sound} />
    <main id="main-content" tabIndex={-1} class="site-shell" ref={main}>
      <div class={betweenGardenAndPlaza ? 'route-view route-view--garden-plaza' : 'route-view'} key={directoryRoute ? 'directory' : routeKey}>{content}</div>
    </main>
    {nextModalId && <ProjectDialog key={nextModalId} projectId={nextModalId} active={!!detailId}
      project={project} runtime={runtime} failed={!!startupFailure} retryIdentity={startupFailure === 'identity' ? retryIdentity : undefined}
      onExit={removeModal} sound={project?.bgmUrl ? sound : undefined} />}
    {mcpApproval && <McpWriteDialog key={mcpApproval.approvalId} approval={mcpApproval}
      onClose={accepted => runtime?.mcp.decide(mcpApproval, accepted)} />}
    <footer class="site-shell site-footer">
      <span>© GDM World</span>
      <ul class="footer-links">
        {canRequest && route.page !== 'new' && <li><a href="#/new">{t.requestAccess}</a></li>}
        <li><a href="https://github.com/metaverse-gdm/gdm-web-world" target="_blank" rel="noopener noreferrer">GitHub<span class="sr-only">{t.opensInNewTab}</span></a></li>
      </ul>
    </footer>
    <PrimaryNav page={navPage} mobile />
  </ToastProvider>
}

export function App() {
  const navigation = useHashRoute()
  const [lang, setLang] = useState(getInitialLanguage)
  const [runtime, setRuntime] = useState<Runtime>()
  const [startupFailure, setStartupFailure] = useState<'identity' | 'other'>()
  const [startupAttempt, setStartupAttempt] = useState(0)
  const retryIdentity = useCallback(() => {
    setStartupFailure(undefined)
    setStartupAttempt(attempt => attempt + 1)
  }, [])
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
      const update = () => refresh(value => value + 1)
      const unsubscribe = next.subscribe(update)
      // GDM shares the runtime's listener set; a future profile backend can
      // notify independently without changing the app's render path.
      const unsubscribeProfiles = subscribeProfiles(update, next)
      stop = () => { unsubscribeProfiles(); unsubscribe(); next.dispose() }
      setRuntime(next)
    }).catch(reason => {
      console.error('app startup', reason)
      if (active) setStartupFailure(reason instanceof SharedIdentityUnavailableError ? 'identity' : 'other')
    })
    return () => { active = false; stop?.() }
  }, [startupAttempt])

  return <LanguageContext.Provider value={lang}>
    <AppShell navigation={navigation} runtime={runtime} startupFailure={startupFailure} retryIdentity={retryIdentity} lang={lang} setLang={setLang} />
  </LanguageContext.Provider>
}

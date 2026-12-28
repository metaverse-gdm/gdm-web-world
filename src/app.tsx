import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { createRuntime } from './lib/runtime'
import type { Runtime } from './lib/runtime'
import { getDisplayName, getProfile, subscribeProfiles } from './lib/identity'
import type { NetworkView } from './lib/network'
import { createLocalPreferences } from './lib/localPreferences'
import { createBgmController } from './lib/bgm'
import { followCatalog } from './lib/launcher/followCatalog'
import { localizedProject } from './lib/localizedProject'
import type { ProjectRecord } from './lib/wires'
import { isHttpUrl, personId } from './lib/wires'
import { isCatalogRoute, personHref, useHashRoute } from './hooks/useHashRoute'
import { useUnreadFeedback } from './hooks/useUnreadFeedback'
import { BackLink, CopyDid, EmptyState, ErrorText } from './components/common'
import { Avatar } from './components/Avatar'
import { InfoHint } from './components/InfoHint'
import { ProfileLinks } from './components/ProfileLinks'
import { StatusDialog, StatusMenuButton } from './components/MemberStatus'
import { WorksPage } from './components/WorksPage'
import { CatalogLoading } from './components/EmptyCatalog'
import { GardenPage } from './components/GardenPage'
import { PlazaPage } from './components/PlazaPage'
import { HomePage } from './components/HomePage'
import { PeopleDirectory } from './components/PeoplePage'
import { LibraryPage } from './components/library/LibraryPage'
import { PersonPage } from './components/PersonPage'
import { TagPage } from './components/TagPage'
import { GroupForm, GroupPage } from './components/Groups'
import { ProjectDialog } from './components/ProjectDialog'
import { ApprovalPrompt, ProjectForm } from './components/ProjectForm'
import { AdminPage } from './components/Admin'
import { SettingsPage } from './components/Settings'
import { FeedbackPage } from './components/FeedbackPage'
import { FeedbackReturn } from './components/FeedbackReturn'
import { rememberFeedbackReturn } from './lib/feedbackReturn'
import { DevelopersPage } from './components/DevelopersPage'
import { developersPageEnabled, MEETUP_JOIN_URL } from './config'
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

function PrimaryNav({ page, unread, mobile = false }: { page: string; unread: number; mobile?: boolean }) {
  const t = useMessages()
  const people = page === 'people' || page === 'person' || page.startsWith('group')
  const works = page === 'catalog' || page === 'tag' || page === 'detail' || page === 'new' || page === 'edit' || page === 'feedback'
  return <nav class={`primary-nav${mobile ? ' primary-nav--mobile' : ''}`} aria-label={t.navigation}>
    <a href="#/" aria-current={page === 'garden' || page === 'plaza' ? 'page' : undefined}><Icon name="garden" />{t.garden.nav.garden}
      {unread > 0 && <><span class="nav-dot" aria-hidden="true" /><span class="sr-only"> · {t.garden.unread.count(unread)}</span></>}</a>
    <a href="#/works" aria-current={works ? 'page' : undefined}><Icon name="gamepad" />{t.garden.nav.works}</a>
    <a href="#/people" aria-current={people ? 'page' : undefined}><Icon name="users" />{t.garden.nav.people}</a>
    <a href="#/library" aria-current={page.startsWith('library') ? 'page' : undefined}><Icon name="book" />{t.library.title}</a>
    <a href="#/home" aria-current={page === 'home' ? 'page' : undefined}><Icon name="home" />{t.home.title}</a>
  </nav>
}

function Header({ runtime, page, unread, lang, setLang, sound }: {
  runtime?: Runtime; page: string; unread: number; lang: Language; setLang(language: Language): void; sound: SoundControl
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
  // Only admins see the approval queue; getRequests() is also empty for everyone else.
  const pendingRequests = role === 'admin' && runtime ? runtime.getRequests().length : 0
  const adminLabel = pendingRequests ? `${t.admin} · ${t.pendingRequests(pendingRequests)}` : t.admin
  const menuLabel = [t.accountMenu, invitations && `${t.groups.invitations} ${invitations}`,
    pendingRequests && t.pendingRequests(pendingRequests)].filter(Boolean).join(' · ')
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
      <PrimaryNav page={page} unread={unread} />
      <div class="app-controls">
        {role && <a class="icon-button" href="#/new" aria-current={page === 'new' ? 'page' : undefined}
          aria-label={t.newProject} data-tooltip={t.newProject}><Icon name="plus" /></a>}
        <div class="header-account" ref={menuRoot} onFocusOut={event => {
          if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false)
        }}>
          <button ref={menuTrigger} class="icon-button header-avatar" type="button" aria-label={menuLabel}
            aria-expanded={menuOpen} aria-controls={menuId} data-pulse={sound.pulse && !menuOpen}
            onClick={() => {
              menuTrigger.current?.focus({ preventScroll: true })
              setMenuOpen(!menuOpen)
            }}>
            <Avatar cid={profile?.imageCid} legacyImage={profile?.legacyImage} />{(invitations > 0 || pendingRequests > 0) && <span class="nav-dot" aria-hidden="true" />}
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
              <a class="header-menu-action nav-groups" href="#/groups" aria-current={page.startsWith('group') ? 'page' : undefined}
                aria-label={groupsLabel} onClick={closeForNavigation}><Icon name="users" />{t.groups.title}{invitations > 0 && <span class="nav-dot" aria-hidden="true" />}</a>
              {role === 'admin' && <a class="header-menu-action nav-admin" href="#/admin" aria-current={page === 'admin' ? 'page' : undefined}
                aria-label={adminLabel} onClick={closeForNavigation}><Icon name="shield" />{t.admin}{pendingRequests > 0 && <span class="nav-dot" aria-hidden="true" />}</a>}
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

function AppShell({ navigation, runtime, startupFailure, lang, setLang }: {
  navigation: ReturnType<typeof useHashRoute>; runtime?: Runtime; startupFailure: boolean;
  lang: Language; setLang(language: Language): void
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
  const ownBackground = route.page === 'garden' || route.page === 'home'
    ? `${route.page}:`
    : route.page === 'catalog' ? `catalog:${'search' in route ? route.search : ''}`
      : route.page === 'person' || route.page === 'group' || route.page === 'tag' ? `${route.page}:${route.id}` : undefined
  const [savedBackground, setSavedBackground] = useState(ownBackground)
  const background = ownBackground ?? (route.page === 'detail' ? savedBackground : undefined)
  if (background !== savedBackground) setSavedBackground(background)
  const separator = background?.indexOf(':') ?? -1
  const backgroundPage = background?.slice(0, separator)
  const backgroundId = background?.slice(separator + 1) ?? ''
  const dialogRoute = catalogRoute || route.page === 'home'
  const routeKey = dialogRoute ? background ?? 'catalog:' : `${route.page}:${route.id ?? ''}`
  // The viewer's own page, and works opened over it, stay out of public stats.
  const personal = backgroundPage === 'home'
  const directoryRoute = route.page === 'people' || route.page === 'groups'
  const navPage = route.page === 'detail' ? backgroundPage ?? 'catalog' : route.page
  const detailId = route.page === 'detail' ? route.id : undefined
  const [modalId, setModalId] = useState(detailId)
  // Keep the dialog mounted when Back reveals the catalog, until its exit animation finishes.
  const previousRoute = useRef(routeKey)
  const nextModalId = dialogRoute ? detailId ?? (previousRoute.current === routeKey ? modalId : undefined) : undefined
  if (modalId !== nextModalId) setModalId(nextModalId)
  // Kept in memory only, so a reload or a later visit never repeats the invitation.
  const [createdId, setCreatedId] = useState<string>()
  const invitesFeedback = !!createdId && detailId === createdId
  useLayoutEffect(() => {
    if (invitesFeedback) return () => setCreatedId(undefined)
  }, [invitesFeedback])
  const removeModal = useCallback(() => setModalId(undefined), [])
  const main = useRef<HTMLElement>(null)
  let pageTitle: string | undefined
  switch (route.page) {
    case 'garden': pageTitle = t.garden.nav.garden; break
    case 'home': pageTitle = t.home.title; break
    case 'plaza': pageTitle = t.plaza.title; break
    case 'catalog': pageTitle = t.garden.nav.works; break
    case 'detail':
    case 'feedback':
    case 'edit': {
      const work = runtime?.getCatalog().projects.get(route.id)
      const name = work && localizedProject(work, lang).title
      const action = route.page === 'edit' ? t.edit : route.page === 'feedback' ? t.feedback.title : undefined
      pageTitle = [action, name].filter(Boolean).join(' · ') || t.garden.nav.works
      break
    }
    case 'tag': pageTitle = t.tagProjects(route.id); break
    case 'library': pageTitle = t.library.title; break
    case 'library-skills': pageTitle = `Skills · ${t.library.title}`; break
    case 'library-agent': pageTitle = `Agent · ${t.library.title}`; break
    case 'library-thread': pageTitle = runtime?.library.view().threads.find(thread => thread.id === route.id)?.title || t.library.title; break
    case 'people': pageTitle = t.garden.nav.people; break
    case 'person': pageTitle = (runtime && getDisplayName(route.id, runtime)) || t.personPage; break
    case 'group': pageTitle = runtime?.getCatalog().groups.get(route.id)?.record.name || t.groups.title; break
    case 'groups': pageTitle = t.groups.title; break
    case 'group-new': pageTitle = t.groups.create; break
    case 'group-edit': pageTitle = t.groups.edit; break
    case 'new': pageTitle = t.newProject; break
    case 'admin': pageTitle = t.admin; break
    case 'settings': pageTitle = t.settings; break
    case 'developers': pageTitle = t.developers.title; break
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
  let content: ComponentChildren
  let canRequest = false
  let project: ProjectRecord | undefined
  const mcpApproval = runtime?.mcp.getApproval()
  if (runtime) {
    const projectId = nextModalId ?? route.id
    if (projectId) project = runtime.getCatalog().projects.get(projectId)
    canRequest = !runtime.getCatalog().roles.get(runtime.getSelf().id)
  }
  // HOME lives in this browser, so it never waits for the runtime.
  if (backgroundPage === 'home') content = <HomePage runtime={runtime} failed={startupFailure} />
  else if (backgroundPage === 'catalog') content = <WorksPage runtime={runtime} failed={startupFailure} initialSearch={backgroundId} impressionsActive={!nextModalId} />
  else if (!runtime && route.page === 'developers') content = <DevelopersPage />
  else if (startupFailure) content = <ErrorText message={t.startupError} />
  else if (!runtime) content = <div class="loading">
    {route.page === 'garden' && <div class="loading-intro">
      <p>{t.loadingIntro}</p>
      <div class="actions">
        <a class="button" href="#/works">{t.exploreWorks}</a>
      </div>
    </div>}
    {route.page === 'garden'
      ? <CatalogLoading startup retry={() => window.location.reload()} />
      : <p role="status">{t.loading}</p>}
  </div>
  else {
    const catalog = runtime.getCatalog()
    const self = runtime.getSelf()
    const role = catalog.roles.get(self.id)
    const denied = <EmptyState message={t.denied}><BackLink /></EmptyState>
    switch (route.page) {
      case 'person':
      case 'group':
      case 'tag':
      case 'garden':
      case 'catalog':
      case 'detail': content = backgroundPage === 'person'
        ? <PersonPage did={backgroundId} runtime={runtime} impressionsActive={!nextModalId} />
        : backgroundPage === 'group'
          ? <GroupPage groupId={backgroundId} runtime={runtime} impressionsActive={!nextModalId} />
          : backgroundPage === 'tag'
            ? <TagPage tag={backgroundId} runtime={runtime} impressionsActive={!nextModalId} />
            : backgroundPage === 'garden' ? <GardenPage runtime={runtime} impressionsActive={!nextModalId} />
              : <WorksPage runtime={runtime} impressionsActive={!nextModalId} />; break
      case 'library':
      case 'library-thread':
      case 'library-skills':
      case 'library-agent': content = <LibraryPage runtime={runtime} page={route.page} threadId={route.id} />; break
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
      case 'new': content = role ? <ProjectForm runtime={runtime} onCreated={setCreatedId} /> : <ApprovalPrompt runtime={runtime} />; break
      case 'edit': content = role && project && personId(project) === self.id
        ? <ProjectForm runtime={runtime} project={project} /> : denied; break
      case 'feedback': content = <FeedbackPage projectId={route.id} project={project} runtime={runtime} />; break
      case 'admin': content = role === 'admin' ? <AdminPage runtime={runtime} /> : denied; break
      case 'settings': content = <SettingsPage runtime={runtime} />; break
      case 'developers': content = <DevelopersPage />; break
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
  const connection = runtime?.getNetwork()
  const unread = useUnreadFeedback(runtime).length
  return <ToastProvider connectionNotice={!personal && <ConnectionNotice status={connection?.status} failed={startupFailure}
    retryExhausted={connection?.retryExhausted} retry={runtime?.retryConnection} />}>
    <a class="skip-link" href="#main-content" onClick={event => {
      event.preventDefault()
      main.current?.focus({ preventScroll: true })
      main.current?.scrollIntoView({ block: 'start' })
    }}>{t.skip}</a>
    {!personal && <Header runtime={runtime} page={navPage} unread={unread} lang={lang} setLang={setLang} sound={sound} />}
    <main id="main-content" tabIndex={-1} class="site-shell" ref={main}>
      {/* The plaza fills the screen, so the guidance waits for the next page. */}
      {!personal && runtime && route.page !== 'plaza' && <FeedbackReturn runtime={runtime} onRequestPage={route.page === 'new'}
        openId={route.page === 'feedback' ? route.id : detailId} />}
      <div class={betweenGardenAndPlaza ? 'route-view route-view--garden-plaza' : 'route-view'} key={directoryRoute ? 'directory' : routeKey}>{content}</div>
    </main>
    {nextModalId && <ProjectDialog key={nextModalId} projectId={nextModalId} active={!!detailId}
      project={project} runtime={runtime} failed={startupFailure} personal={personal}
      invitesFeedback={invitesFeedback} onInviteClose={() => setCreatedId(undefined)}
      onExit={removeModal} sound={project?.bgmUrl ? sound : undefined} />}
    {mcpApproval && <McpWriteDialog key={mcpApproval.approvalId} approval={mcpApproval}
      onClose={accepted => runtime?.mcp.decide(mcpApproval, accepted)} />}
    {!personal && <footer class="site-shell site-footer">
      <span>© GDM World</span>
      <ul class="footer-links">
        <li><a href={MEETUP_JOIN_URL} target="_blank" rel="noopener noreferrer">{t.meetup.footer}<span class="sr-only">{t.opensInNewTab}</span></a></li>
        {canRequest && route.page !== 'new' && <li><a href="#/new" onClick={() => { if (route.page === 'feedback' && project) rememberFeedbackReturn(route.id) }}>{t.requestAccess}</a></li>}
        {developersPageEnabled() && <li><a href="#/developers" aria-current={route.page === 'developers' ? 'page' : undefined}>{t.developers.title}</a></li>}
        <li><a href="https://github.com/metaverse-gdm/gdm-web-world" target="_blank" rel="noopener noreferrer">GitHub<span class="sr-only">{t.opensInNewTab}</span></a></li>
      </ul>
    </footer>}
    {!personal && <PrimaryNav page={navPage} unread={unread} mobile />}
  </ToastProvider>
}

export function App() {
  const navigation = useHashRoute()
  const [lang, setLang] = useState(getInitialLanguage)
  const [runtime, setRuntime] = useState<Runtime>()
  const [startupFailure, setStartupFailure] = useState(false)
  const [version, refresh] = useState(0)
  useLayoutEffect(() => { persistLanguage(lang) }, [lang])
  // Shortcuts to catalog works are kept current wherever the visitor is, for a later offline visit.
  useLayoutEffect(() => {
    if (runtime) followCatalog(runtime.getCatalog().projects, lang)
  }, [runtime, version, lang])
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
      if (active) setStartupFailure(true)
    })
    return () => { active = false; stop?.() }
  }, [])

  return <LanguageContext.Provider value={lang}>
    <AppShell navigation={navigation} runtime={runtime} startupFailure={startupFailure} lang={lang} setLang={setLang} />
  </LanguageContext.Provider>
}

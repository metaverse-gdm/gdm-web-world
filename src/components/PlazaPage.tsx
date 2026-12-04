import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { personHref, plazaLink } from '../hooks/useHashRoute'
import { useMessages } from '../i18n'
import { loadProfileImageUrl } from '../lib/identity'
import { billboardMembers } from '../lib/plaza/members'
import type { PlazaScene } from '../lib/plaza/scene'
import type { Runtime } from '../lib/runtime'
import { subscribeTheme } from '../theme'
import { Avatar, PresenceDot } from './Avatar'
import { ActivityBadge, GardenMemberCard, useGardenMembers } from './GardenMembers'
import { Icon } from './Icon'
import { InfoHint } from './InfoHint'
import { StandInBadge } from './StandIn'
import { createVrmSource } from '../lib/identity/vrmSource'
import { VrmCredits } from './VrmCredits'

export function PlazaPage({ runtime }: { runtime: Runtime }) {
  const t = useMessages()
  const members = billboardMembers(useGardenMembers(runtime, true), runtime.getCatalog(), runtime.getSelf().id, t.unnamedPerson)
  const [stage, setStage] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  const [selected, setSelected] = useState<string>()
  const member = members.find(member => member.did === selected)
  const ready = stage === 'ready', fallback = stage === 'unavailable'
  const page = useRef<HTMLElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const overlay = useRef<HTMLDivElement>(null)
  const notice = useRef<HTMLParagraphElement>(null)
  const previousFocus = useRef<Element | null>(null)
  const scene = useRef<PlazaScene>()
  const source = useMemo(() => createVrmSource(undefined, () => runtime.getCatalog().avatarBlocks), [runtime])
  useEffect(() => {
    let active = true
    let unsubscribeTheme: (() => void) | undefined
    function closeScene() {
      unsubscribeTheme?.()
      scene.current?.dispose()
      scene.current = undefined
      source.clear()
    }
    function unavailable() {
      if (!active) return
      const focused = document.activeElement
      if (focused && page.current?.contains(focused) && !focused.matches('.plaza-back')) previousFocus.current = focused
      setStage('unavailable')
      closeScene()
    }
    // The home route imports only this lightweight shell. Both the renderer and
    // the scene implementation are requested on entry to the plaza.
    void Promise.all([import('three'), import('../lib/plaza/scene')]).then(([three, { createPlazaScene }]) => {
      if (!active || !canvas.current || !overlay.current) return
      scene.current = createPlazaScene(three, canvas.current, overlay.current, loadProfileImageUrl, setSelected, unavailable,
        source, () => runtime.getCatalog().avatarBlocks)
      unsubscribeTheme = subscribeTheme(() => scene.current?.updateTheme())
      setStage('ready')
    }).catch(unavailable)
    return () => { active = false; closeScene() }
  }, [runtime, source])
  useEffect(() => {
    if (stage === 'ready') scene.current?.setMembers(members, { online: t.presence.online, offline: t.plaza.offline, ai: t.standin.badge })
  }, [members, stage, t])
  useLayoutEffect(() => {
    if (!fallback || !previousFocus.current) return
    if (document.activeElement === document.body || document.activeElement === previousFocus.current) notice.current?.focus()
    previousFocus.current = null
  }, [fallback])

  return <section class={fallback ? 'plaza-page plaza-page--fallback' : 'plaza-page'} ref={page} aria-labelledby="plaza-title">
    <canvas class="plaza-canvas" ref={canvas} hidden={fallback} tabIndex={ready ? 0 : -1} aria-label={ready ? t.plaza.controls : undefined} />
    <div class="plaza-labels" ref={overlay} hidden={fallback} />
    <header class="plaza-toolbar">
      <a class="button plaza-back" href="#/" onClick={plazaLink}><Icon name="back" />{t.plaza.back}</a>
      <h1 id="plaza-title">{t.plaza.title}</h1>
      {ready && <InfoHint>{t.plaza.controls}</InfoHint>}
    </header>
    {stage === 'loading' && <div class="plaza-message" role="status">{t.plaza.loading}</div>}
    {fallback && <div class="plaza-fallback">
      <p class="plaza-message" role="status" ref={notice} tabIndex={-1}>
        {t.plaza.unavailable}{members.length > 0 && ` ${t.plaza.fallbackProfiles}`}
      </p>
      <a class="button plaza-works" href="#/works">{t.garden.seeWorks}</a>
      {members.length > 0 && <ul class="people-grid" role="list" aria-label={t.garden.members}>
        {members.map(({ imageCid, legacyImage, ...member }) => <li key={member.did}>
          <GardenMemberCard member={{ ...member, profile: { imageCid, legacyImage } }} runtime={runtime} />
        </li>)}
      </ul>}
    </div>}
    {stage !== 'loading' && members.length === 0 && <p class="plaza-empty">{t.garden.noMembers}</p>}
    {ready && <>
      <div class="plaza-zoom">
        <button type="button" class="icon-button" aria-label={t.plaza.zoomIn} title={t.plaza.zoomIn} onClick={() => scene.current?.zoom(-.18)}><Icon name="plus" /></button>
        <button type="button" class="icon-button" aria-label={t.plaza.zoomOut} title={t.plaza.zoomOut} onClick={() => scene.current?.zoom(.18)}><svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M5 12h14" /></svg></button>
      </div>
      {member && <aside class="plaza-member-card" key={member.did} aria-label={member.name}>
        <Avatar cid={member.imageCid} legacyImage={member.legacyImage} large />
        <div class="plaza-member-details">
          <bdi>{member.name}</bdi>
          <span class="plaza-member-presence">{member.online ? <><PresenceDot activity={member.presence?.activity ?? 'online'} />{t.presence.online}</> : member.standIn ? t.standin.title : t.plaza.offline}</span>
          <ActivityBadge activity={member.activity} status={member.status} presence={member.presence} />
          <div class="plaza-member-actions">
            <a class="button" href={personHref(member.did)}><Icon name="user" />{t.personPage}</a>
            {member.standIn && <StandInBadge runtime={runtime} did={member.did} name={member.name} />}
          </div>
        </div>
        <button class="icon-button" type="button" aria-label={t.close} onClick={() => setSelected(undefined)}><Icon name="close" /></button>
        {member.vrmRef && <VrmCredits key={JSON.stringify([member.vrmRef, member.sha256, member.attested])} member={member} runtime={runtime} source={source} />}
      </aside>}
    </>}
  </section>
}

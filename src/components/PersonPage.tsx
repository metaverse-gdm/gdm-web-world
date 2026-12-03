import { useId, useMemo } from 'preact/hooks'
import { useMessages } from '../i18n'
import { getDisplayName, getProfile, updateMyProfile } from '../lib/identity'
import type { Runtime } from '../lib/runtime'
import { personId } from '../lib/wires'
import { CatalogPage } from './Catalog'
import { BackLink, CopyDid, EmptyWorksActions } from './common'
import { GroupLink } from './Groups'
import { useProfileWrites } from './InlineProfileEdit'
import { PersonStatus } from './MemberStatus'
import { ProfileFields } from './ProfileFields'
import { StandInBadge, StandInNotes, StandInSettingsButton } from './StandIn'
import { VrmSettings } from './VrmSettings'

export function PersonPage({ did, runtime, impressionsActive }: { did: string; runtime: Runtime; impressionsActive: boolean }) {
  const t = useMessages()
  const headingId = useId()
  const write = useProfileWrites()
  const catalog = runtime.getCatalog()
  const self = runtime.getSelf()
  const projects = useMemo(() => new Map([...catalog.projects].filter(([, project]) => personId(project) === did)), [catalog.projects, did])
  const profile = getProfile(did, runtime)
  const name = getDisplayName(did, runtime)
  const bio = profile?.bio
  const own = self.id === did
  const canEdit = own && !!catalog.roles.get(did)
  const groups = [...catalog.groups.values()].filter(group => group.members.includes(did))
  const invitations = own ? [...catalog.groups.values()].filter(group => group.invited.includes(did)) : []
  const delegated = own ? !!self.delegation : [...projects.values()].some(project => project.fromId !== did)

  return <>
    <section class="person-profile" aria-labelledby={headingId}>
      <BackLink label={t.allProjects} />
      <div class="panel profile-panel">
        <ProfileFields key={did} headingId={headingId} name={name} bio={bio} imageCid={profile?.imageCid} legacyImage={profile?.legacyImage} links={profile?.links} editable={canEdit}
          presence={runtime.getPresence(did)?.activity}
          onSave={patch => write(async () => {
            if (runtime.getSelf().id !== did || !runtime.getCatalog().roles.get(did)) throw new Error(t.denied)
            const displayName = patch.displayName ?? getDisplayName(did, runtime)
            if (!displayName) throw new Error(t.profileNameFirst)
            await updateMyProfile(patch, runtime)
          })}>
          {!!catalog.roles.get(self.id) && <CopyDid did={did} delegated={delegated} />}
          <PersonStatus did={did} runtime={runtime} editable={canEdit} />
        </ProfileFields>
        {canEdit && <VrmSettings key={did} runtime={runtime} />}
        {canEdit ? <StandInSettingsButton runtime={runtime} />
          : <StandInBadge runtime={runtime} did={did} name={name ?? t.unnamedPerson} />}
        <StandInNotes runtime={runtime} did={did} />
        {own && !canEdit && !bio && <p class="muted">{t.profileNeedsMember}</p>}
        {(groups.length > 0 || invitations.length > 0) && <div class="person-groups">
          {groups.length > 0 && <><h2 class="profile-subheading">{t.groups.mine}</h2>
            <ul class="group-chips">{groups.map(group => <li key={group.record.groupId}><GroupLink group={group} /></li>)}</ul></>}
          {invitations.length > 0 && <><h2 class="profile-subheading">{t.groups.invitations}</h2>
            <ul class="group-chips">{invitations.map(group => <li key={group.record.groupId}><GroupLink group={group} /></li>)}</ul></>}
        </div>}
      </div>
      <h2 class="person-projects-heading">{t.personProjects}<span class="muted">{projects.size}</span></h2>
    </section>
    <CatalogPage runtime={runtime} projects={projects} groupFor={runtime.groupFor} trackProject={runtime.trackProject}
      impressionsActive={impressionsActive} label={t.personProjects} emptyMessage={t.noPersonProjects}
      emptyActions={<EmptyWorksActions canPost={canEdit} />} />
  </>
}

import { useId, useMemo } from 'preact/hooks'
import { useMessages } from '../i18n'
import type { Runtime } from '../lib/runtime'
import { personId } from '../lib/wires'
import { CatalogPage } from './Catalog'
import { BackLink, CopyDid } from './common'
import { GroupLink } from './Groups'
import { useProfileWrites } from './InlineProfileEdit'
import { ProfileFields } from './ProfileFields'

export function PersonPage({ did, runtime, impressionsActive }: { did: string; runtime: Runtime; impressionsActive: boolean }) {
  const t = useMessages()
  const headingId = useId()
  const write = useProfileWrites()
  const catalog = runtime.getCatalog()
  const self = runtime.getSelf()
  const projects = useMemo(() => new Map([...catalog.projects].filter(([, project]) => personId(project) === did)), [catalog.projects, did])
  const name = runtime.displayNameFor(did)
  const bio = runtime.bioFor(did)
  const avatarCid = runtime.avatarFor(did)
  const links = runtime.linksFor(did)
  const own = self.id === did
  const canEdit = own && !!catalog.roles.get(did)
  const groups = [...catalog.groups.values()].filter(group => group.members.includes(did))
  const invitations = own ? [...catalog.groups.values()].filter(group => group.invited.includes(did)) : []
  const delegated = own ? !!self.delegation : [...projects.values()].some(project => project.fromId !== did)

  return <>
    <section class="person-profile" aria-labelledby={headingId}>
      <BackLink label={t.allProjects} />
      <div class="panel profile-panel">
        <ProfileFields key={did} headingId={headingId} name={name} bio={bio} avatarCid={avatarCid} links={links} editable={canEdit}
          onSave={patch => write(async () => {
            if (runtime.getSelf().id !== did || !runtime.getCatalog().roles.get(did)) throw new Error(t.denied)
            const displayName = patch.name ?? runtime.displayNameFor(did)
            if (!displayName) throw new Error(t.profileNameFirst)
            await runtime.saveProfile({ displayName, bio: patch.bio ?? runtime.bioFor(did) ?? '',
              ...(patch.avatarCid !== undefined ? { avatarCid: patch.avatarCid } : {}),
              ...(patch.links !== undefined ? { links: patch.links } : {}) })
          })}>
          <CopyDid did={did} delegated={delegated} />
        </ProfileFields>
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
    <CatalogPage runtime={runtime} projects={projects} displayNameFor={runtime.displayNameFor} avatarFor={runtime.avatarFor} groupFor={runtime.groupFor} trackProject={runtime.trackProject}
      impressionsActive={impressionsActive} label={t.personProjects} emptyMessage={t.noPersonProjects} />
  </>
}

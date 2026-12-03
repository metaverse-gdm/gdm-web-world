import { useMessages } from '../i18n'
import type { Runtime } from '../lib/runtime'
import { BackLink, EmptyState, EmptyWorksActions } from './common'
import { GardenMemberCard, useGardenMembers } from './GardenMembers'
import { GroupsPage } from './Groups'
import { Icon } from './Icon'
import { InfoHint } from './InfoHint'

export function PeopleDirectory({ runtime, groups }: { runtime: Runtime; groups: boolean }) {
  const t = useMessages()
  const canCreate = runtime.getCatalog().roles.has(runtime.getSelf().id)
  return <div class="screen-stack">
    <div class="directory-heading">
      <div class="garden-section-heading" inert={groups}>
        <h1>{t.garden.members}</h1><InfoHint>{t.garden.activityHint}</InfoHint>
      </div>
      <div class="row-between" inert={!groups}>
        <BackLink />
        {canCreate && <a class="button primary" href="#/g/new"><Icon name="plus" />{t.groups.create}</a>}
      </div>
    </div>
    <nav class="language-switcher directory-switcher" aria-label={t.garden.nav.people}>
      <a href="#/people" aria-current={!groups ? 'page' : undefined}><Icon name="user" />{t.garden.nav.people}</a>
      <a href="#/groups" aria-current={groups ? 'page' : undefined}><Icon name="users" />{t.groups.title}</a>
    </nav>
    {groups ? <GroupsPage runtime={runtime} /> : <PeoplePage runtime={runtime} />}
  </div>
}

export function PeoplePage({ runtime }: { runtime: Runtime }) {
  const t = useMessages()
  const members = useGardenMembers(runtime)
  return <section class="screen-stack people-page">
    {members.length ? <ul class="people-grid" aria-label={t.garden.members}>
      {members.map(member => <li key={member.did}><GardenMemberCard member={member} runtime={runtime} bio /></li>)}
    </ul> : <EmptyState message={t.garden.noMembers}><EmptyWorksActions /></EmptyState>}
  </section>
}

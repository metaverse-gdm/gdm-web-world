import { useMessages } from '../i18n'
import type { Runtime } from '../lib/runtime'
import { EmptyState } from './common'
import { GardenMemberCard, useGardenMembers } from './GardenMembers'
import { Icon } from './Icon'
import { InfoHint } from './InfoHint'

export function PeopleDirectoryNav({ groups = false }: { groups?: boolean }) {
  const t = useMessages()
  return <nav class="language-switcher directory-switcher" aria-label={t.garden.nav.people}>
    <a href="#/people" aria-current={!groups ? 'page' : undefined}><Icon name="user" />{t.garden.nav.people}</a>
    <a href="#/groups" aria-current={groups ? 'page' : undefined}><Icon name="users" />{t.groups.title}</a>
  </nav>
}

export function PeoplePage({ runtime }: { runtime: Runtime }) {
  const t = useMessages()
  const members = useGardenMembers(runtime)
  return <section class="screen-stack people-page">
    <div class="garden-section-heading"><h1>{t.garden.members}</h1><InfoHint>{t.garden.activityHint}</InfoHint></div>
    <PeopleDirectoryNav />
    {members.length ? <ul class="people-grid" aria-label={t.garden.members}>
      {members.map(member => <li key={member.did}><GardenMemberCard member={member} runtime={runtime} bio /></li>)}
    </ul> : <EmptyState message={t.garden.noMembers} />}
  </section>
}

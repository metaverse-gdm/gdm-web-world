import { personHref } from '../hooks/useHashRoute'
import { useMessages } from '../i18n'
import { getDisplayName, useMembers } from '../lib/identity'
import type { MemberView } from '../lib/identity'
import { memberActivities } from '../lib/memberActivity'
import type { Activity } from '../lib/memberActivity'
import type { Runtime } from '../lib/runtime'
import type { Presence } from '../lib/presence'
import { memberStatus, useStatusClock } from '../lib/status'
import type { MemberStatus } from '../lib/status'
import { compareStrings } from '../lib/wireSign'
import { Avatar } from './Avatar'
import { Icon } from './Icon'
import { PresenceStatusBadge } from './MemberStatus'
import { StandInBadge } from './StandIn'

/** `status` is the member's own unexpired status, shown instead of the derived activity. */
export type GardenMember = MemberView & { name: string; activity: Activity; lastActiveAt: number; status?: MemberStatus; presence?: Presence }

export function useGardenMembers(runtime: Runtime, onlineFirst = false): GardenMember[] {
  const t = useMessages()
  const members = useMembers(runtime)
  const now = useStatusClock(runtime)
  const catalog = runtime.getCatalog()
  const activities = new Map(memberActivities(catalog, now).map(activity => [activity.did, activity]))
  return members.map(member => ({ ...member,
    name: member.profile?.displayName ?? getDisplayName(member.did, runtime) ?? t.unnamedPerson,
    activity: activities.get(member.did)?.activity ?? 'idle',
    lastActiveAt: activities.get(member.did)?.lastActiveAt ?? 0,
    status: memberStatus(catalog, member.did, now),
    presence: runtime.getPresence(member.did),
  })).sort((a, b) => (onlineFirst ? Number(!!b.presence) - Number(!!a.presence) : 0)
    || b.lastActiveAt - a.lastActiveAt || compareStrings(a.did, b.did))
}

const activityIcons = { developing: 'tool', published: 'sparkles', reviewing: 'chat', idle: 'moon' } as const

export function ActivityBadge({ activity, status, presence }: { activity: Activity; status?: MemberStatus; presence?: Presence }) {
  const t = useMessages()
  if (status || presence && presence.activity !== 'online') return <PresenceStatusBadge status={status} presence={presence} />
  return <span class="garden-activity" data-activity={activity}><Icon name={activityIcons[activity]} /><span>{t.garden.activity[activity]}</span></span>
}

type GardenMemberCardMember = Pick<GardenMember, 'did' | 'name' | 'activity' | 'status' | 'presence'> & {
  profile?: Pick<NonNullable<GardenMember['profile']>, 'imageCid' | 'legacyImage' | 'bio'>
}

export function GardenMemberCard({ member, runtime, bio = false }: { member: GardenMemberCardMember; runtime: Runtime; bio?: boolean }) {
  return <div class="garden-member-entry"><a class="garden-member-card" href={personHref(member.did)}>
          <Avatar cid={member.profile?.imageCid} legacyImage={member.profile?.legacyImage} large presence={member.presence?.activity} />
    <span class="garden-member-text">
      <bdi class="garden-member-name" title={member.name}>{member.name}</bdi>
      <ActivityBadge activity={member.activity} status={member.status} presence={member.presence} />
      {bio && member.profile?.bio && <p class="garden-member-bio" title={member.profile.bio}>{member.profile.bio}</p>}
    </span>
  </a><StandInBadge runtime={runtime} did={member.did} name={member.name} /></div>
}

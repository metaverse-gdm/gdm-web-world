import { personHref } from '../hooks/useHashRoute'
import { useMessages } from '../i18n'
import { getDisplayName, useMembers } from '../lib/identity'
import type { MemberView } from '../lib/identity'
import { memberActivities } from '../lib/memberActivity'
import type { Activity } from '../lib/memberActivity'
import type { Runtime } from '../lib/runtime'
import { memberStatus, useStatusClock } from '../lib/status'
import type { MemberStatus } from '../lib/status'
import { compareStrings } from '../lib/wireSign'
import { Avatar } from './Avatar'
import { Icon } from './Icon'
import { StatusBadge } from './MemberStatus'

/** `status` is the member's own unexpired status, shown instead of the derived activity. */
export type GardenMember = MemberView & { name: string; activity: Activity; lastActiveAt: number; status?: MemberStatus }

export function useGardenMembers(runtime: Runtime): GardenMember[] {
  const members = useMembers(runtime)
  const now = useStatusClock(runtime)
  const catalog = runtime.getCatalog()
  const activities = new Map(memberActivities(catalog, now).map(activity => [activity.did, activity]))
  return members.map(member => ({ ...member,
    name: member.profile?.displayName ?? getDisplayName(member.did, runtime) ?? `${member.did.slice(0, 15)}…${member.did.slice(-6)}`,
    activity: activities.get(member.did)?.activity ?? 'idle',
    lastActiveAt: activities.get(member.did)?.lastActiveAt ?? 0,
    status: memberStatus(catalog, member.did, now),
  })).sort((a, b) => b.lastActiveAt - a.lastActiveAt || compareStrings(a.did, b.did))
}

const activityIcons = { developing: 'tool', published: 'sparkles', reviewing: 'chat', idle: 'moon' } as const

export function ActivityBadge({ activity, status }: { activity: Activity; status?: MemberStatus }) {
  const t = useMessages()
  if (status) return <StatusBadge status={status} />
  return <span class="garden-activity" data-activity={activity}><Icon name={activityIcons[activity]} /><span>{t.garden.activity[activity]}</span></span>
}

export function GardenMemberCard({ member, bio = false }: { member: GardenMember; bio?: boolean }) {
  return <a class="garden-member-card" href={personHref(member.did)}>
    <Avatar cid={member.profile?.imageCid} large />
    <span class="garden-member-text">
      <bdi class="garden-member-name" title={member.name}>{member.name}</bdi>
      <ActivityBadge activity={member.activity} status={member.status} />
      {bio && member.profile?.bio && <p class="garden-member-bio" title={member.profile.bio}>{member.profile.bio}</p>}
    </span>
  </a>
}

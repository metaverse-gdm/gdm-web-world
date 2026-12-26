import { loadDelegationFor, signWireWithDelegation } from '@tik-choco/mistai/identity'
import { GLOBAL_ROOM_ID } from '../config'
import { isEd25519DidKey } from '../crypto/didIdentity'
import type { DidIdentity } from '../crypto/didIdentity'
import { CLOCK_SKEW_MS, DAY_MS, verifyDelegationSync } from './delegation'
import { validEmoji } from './emoji'
import { isLanguage } from './languages'
import type { Language } from './languages'
import { parseStatsDay, retainedStatsDay } from './statsDays'
import { isSignature, verifyWire } from './wireSign'

export const LIMITS = {
  title: 100, summary: 240, description: 4000, url: 512, tags: 8, tag: 24,
  recruitmentRole: 24, recruitmentRoles: 8, recruitmentDescription: 1000, recruitmentContact: 512,
  // Leave room for mistlib's framing within its 64 KiB transport limit.
  displayName: 48, bio: 1000, request: 600, note: 240, wireBytes: 63 * 1024, recordBytes: 56 * 1024, syncKeys: 128, syncRecords: 64,
  statsProjects: 200, statsBytes: 10 * 1024, groupName: 48, groupMembers: 50, media: 12, review: 280, reviewQuestion: 120,
  highlights: 8, highlight: 40, profileLinks: 8, profileLinkLabel: 32, statusText: 24, statusPreset: 32,
  threadText: 8000, replyText: 2000, replyRefs: 20, skillName: 64, skillDescription: 1024, skillBytes: 440 * 1024, sealed: 48 * 1024, sealedProject: 53 * 1024, grantWraps: 128,
  standinPersona: 400, standinPackLines: 12, standinPackLine: 120, standinNote: 200, standinNotes: 50,
} as const
export const REQUEST_INTERVAL_MS = 60_000
// Background browser timers can run only once per minute; leave room for jitter.
export const PRESENCE_TTL_MS = 90_000
export const PRESENCE_MAX_BYTES = 2048
export type Role = 'member' | 'admin'
export type VaultConfig = { mode: 'off' | 'auto' | 'custom'; room: string; rev: number; by: string }

export type ProjectText = { title: string; summary: string; description: string }
/**
 * One gallery entry: an uploaded image blob (with an optional small `thumb` blob
 * for cards and filmstrips), or an https image / video file / video page URL.
 * The first entry is the project's cover.
 */
export type MediaItem = { cid: string; thumb?: string } | { url: string }
export const recruitmentRoles = ['programmer', 'graphics', 'sound', 'planner', 'writer', 'tester', 'other'] as const
export type RecruitmentRole = typeof recruitmentRoles[number]
export type ProjectRecruitment = { roles: string[]; description: string; contact?: string }
export const projectKinds = ['game', 'tool', 'art'] as const
export type ProjectKind = typeof projectKinds[number]
export const validProjectKind = (value: unknown): value is ProjectKind =>
  projectKinds.some(kind => kind === value)
export const contentRatings = ['adult'] as const
export type ContentRating = typeof contentRatings[number]
export const validContentRating = (value: unknown): value is ContentRating =>
  contentRatings.some(rating => rating === value)
/**
 * Who can read a work that is not public. Its content travels encrypted: `members` for every approved
 * member of GDM World, `group` for the current members of `groupId`.
 */
export const visibilities = ['members', 'group'] as const
export type Visibility = typeof visibilities[number]
export const validVisibility = (value: unknown): value is Visibility => visibilities.some(visibility => visibility === value)
/** Stands for all approved members where a group ID names the readers of sealed content. Never a real group. */
export const MEMBERS_SCOPE = '00000000-0000-4000-8000-000000000000'
export type ProjectFields = ProjectText & {
  /** Absent for public works. Public signed records never carry it; it is set on works opened from sealed records. */
  visibility?: Visibility
  /** On received signed records, use explicitProjectKind/projectKind to ignore future categories. */
  kind?: ProjectKind
  lang?: Language; translations?: Partial<Record<Language, ProjectText>>
  url?: string; gameUrl?: string; repoUrl?: string; tags: string[]; thumbnailCid?: string; thumbnailUrl?: string
  /** Short author-written card captions, omitted to use automatic highlights. */
  highlights?: string[]
  bgmUrl?: string
  /** Gallery shown on the detail view, in order. Omitted rather than empty. */
  media?: MediaItem[]
  /** Shown under the group only while the author is one of its current members. */
  groupId?: string
  /** Present only while the project is recruiting. */
  recruitment?: ProjectRecruitment
  /** Present when the author selects VRChat world publication. */
  vrchatWorld?: true
  /** Present only for works the author marks as adult. Absent or unrecognized values mean all ages. */
  contentRating?: ContentRating
  /** Optional author question shown near the review input. Answers are ordinary reviews. */
  reviewQuestion?: string
}
type ProjectUpsert = ProjectFields & {
  type: 'gdmw:project-upsert'; projectId: string; createdAt: number; updatedAt: number; rev: number
}
/** A work only its readers can open. `files` lists its encrypted images, so that anyone can keep them stored. */
type ProjectSealed = {
  type: 'gdmw:project-sealed'; projectId: string; createdAt: number; updatedAt: number; rev: number; files?: string[]; sealed: Sealed
}
/** What a sealed work contains. `keys` opens each of its images by content ID. */
export type SealedProjectBody = { fields: Omit<ProjectFields, 'visibility'>; keys?: Record<string, string> }
type ProjectDelete = { type: 'gdmw:project-delete'; projectId: string; deletedAt: number }
type Approval = {
  type: 'gdmw:approval'; subject: string; role: Role; issuedAt: number; expiresAt?: number; note?: string
  requestSignature?: string
}
type Revocation = { type: 'gdmw:revocation'; subject: string; revokedAt: number }
export type GroupFields = { name: string; bio?: string; avatarCid?: string; members: string[] }
type GroupUpsert = GroupFields & {
  type: 'gdmw:group-upsert'; groupId: string; createdAt: number; updatedAt: number; rev: number
}
type GroupDelete = { type: 'gdmw:group-delete'; groupId: string; deletedAt: number }
/** Signed by an invited person to accept (`joined`) or leave a group. */
type GroupMembership = { type: 'gdmw:group-membership'; groupId: string; joined: boolean; updatedAt: number }
export type ProfileLink = { url: string; label?: string }
type Profile = { type: 'gdmw:profile'; displayName: string; bio?: string; avatarCid?: string; links?: ProfileLink[]; updatedAt: number }
type Reaction = { type: 'gdmw:reaction'; projectId: string; emoji: string; active: boolean; updatedAt: number }
type Review = { type: 'gdmw:review'; projectId: string; reviewId: string; text: string; createdAt: number; updatedAt: number }
/** A review of a work that is not public, readable by the same people. */
type ReviewSealed = { type: 'gdmw:review-sealed'; projectId: string; reviewId: string; createdAt: number; updatedAt: number; sealed: Sealed }
export type SealedReviewBody = { text: string }
/** Review IDs are scoped to the author and project, including moderation tombstones. */
type ReviewDelete = { type: 'gdmw:review-delete'; projectId: string; reviewId: string; author: string; deletedAt: number }
export const statusPresets = ['developing', 'illustrating', 'composing', 'playing', 'recruiting', 'resting'] as const
export type StatusPreset = typeof statusPresets[number]
export const validStatusPreset = (value: unknown): value is StatusPreset => statusPresets.some(preset => preset === value)
/** A member's own status. Neither preset nor text clears it; the latest `setAt` wins. */
export type StatusFields = { preset?: StatusPreset; text?: string; expiresAt?: number }
type Status = StatusFields & { type: 'gdmw:status'; setAt: number }
export type StandInFields = {
  enabled: boolean; persona?: string; sources: { works: boolean; profile: boolean }; pack?: string[]
}
type StandIn = StandInFields & { type: 'gdmw:standin'; updatedAt: number }
type StandInNote = { type: 'gdmw:standin-note'; subject: string; text: string; projectId?: string; createdAt: number }
/** The original signature identifies an immutable note; only its author can retract it. */
type StandInNoteDelete = { type: 'gdmw:standin-note-delete'; subject: string; noteSignature: string; deletedAt: number }
type ApprovalRequest = { type: 'gdmw:approval-request'; displayName: string; message: string; requestedAt: number }
type RequestReject = { type: 'gdmw:request-reject'; subject: string; requestSignature: string; rejectedAt: number }
export const STATS_FLAGS = { impression: 1, detail: 2, click: 4 } as const
export type StatsMetric = keyof typeof STATS_FLAGS
type Stats = { type: 'gdmw:stats'; day: string; views: Record<string, number>; updatedAt: number }
type Digest = { type: 'gdmw:sync-digest'; keys: string[]; statsDays?: string[] }
type Want = { type: 'gdmw:sync-want'; keys: string[] }
type SyncRecords = { type: 'gdmw:sync-records'; records: SignedRecord[] }
type Config = { type: 'gdmw:vault-config'; config: VaultConfig; configuredAt?: number }
export type PresenceActivity = 'online' | 'playing' | 'developing'
/** Ephemeral signed message, never a catalog or sync record. */
export type PresencePayload = { type: 'gdmw:presence'; activity: string; since: number; sentAt: number; projectId?: string }
type AvatarRights = { type: 'gdmw:avatar-rights'; peerId: string; sentAt: number; sha256?: string; cleared?: true; standinVrm: boolean; attested: boolean }
type AvatarBlock = { type: 'gdmw:avatar-block'; sha256?: string; cid?: string; reason?: string; blockedAt: number }

export const threadKinds = ['guide', 'question', 'chat'] as const
export type ThreadKind = typeof threadKinds[number]
export type ThreadBody = { kind: ThreadKind; title: string; text: string; projectId?: string; agent?: true }
/** `refs` binds each `>>n` in the text to the reply the writer saw under that number (1 is the thread itself). */
export type ReplyBody = { text: string; refs?: { n: number; id: string }[]; agent?: true }
/** `key` opens the file of a group-only skill, and is itself only ever sent sealed. */
export type SkillBody = {
  name: string; description: string; version: string; sha256: string; size: number
  projectId?: string; threadId?: string; key?: string
}
/** A body only current members of the group can open. See lib/library/seal.ts. */
export type Sealed = { groupId: string; keyId: string; iv: string; data: string }
type Scoped<Body> = { body: Body; sealed?: undefined } | { sealed: Sealed; body?: undefined }
export type LibraryThread = { type: 'gdmw:library-thread'; threadId: string; createdAt: number } & Scoped<ThreadBody>
export type LibraryReply = { type: 'gdmw:library-reply'; threadId: string; replyId: string; createdAt: number } & Scoped<ReplyBody>
/** One version of a skill. `file` is the content ID of its (possibly encrypted) ZIP. */
export type LibrarySkill = {
  type: 'gdmw:library-skill'; skillId: string; file: string; createdAt: number; updatedAt: number; rev: number
} & Scoped<SkillBody>
export const libraryItems = ['thread', 'reply', 'skill'] as const
export type LibraryItem = typeof libraryItems[number]
export type LibraryDelete = { type: 'gdmw:library-delete'; item: LibraryItem; id: string; author: string; deletedAt: number }
export const libraryMarks = ['vote', 'pin', 'download'] as const
export type LibraryMarkName = typeof libraryMarks[number]
export type LibraryMark = { type: 'gdmw:library-mark'; mark: LibraryMarkName; id: string; active: boolean; updatedAt: number }
/** The X25519 public key of one device, which receives group keys. */
export type LibraryKey = { type: 'gdmw:library-key'; key: string; updatedAt: number }
/** Hands a group key to the devices of its members, encrypted for each of them. */
export type LibraryGrant = {
  type: 'gdmw:library-grant'; groupId: string; keyId: string; epk: string; wraps: { to: string; box: string }[]; createdAt: number
}
export type LibraryPayload = LibraryThread | LibraryReply | LibrarySkill | LibraryDelete | LibraryMark | LibraryKey | LibraryGrant

export type CatalogPayload = LibraryPayload | ProjectUpsert | ProjectSealed | ReviewSealed | ProjectDelete | Approval | Revocation | Profile
  | GroupUpsert | GroupDelete | GroupMembership | Reaction | Review | ReviewDelete | Status | StandIn | StandInNote | StandInNoteDelete | AvatarBlock
export type RequestPayload = ApprovalRequest | RequestReject
export type WirePayload = CatalogPayload | RequestPayload | Stats | Digest | Want | SyncRecords | Config | PresencePayload | AvatarRights

type Envelope = { v: 1; roomId: typeof GLOBAL_ROOM_ID; fromId: string; signature: string; delegation?: unknown }
export type Wire = WirePayload & Envelope
type SignedRecord = (CatalogPayload | RequestPayload | Stats) & Envelope
declare const verifiedBrand: unique symbol
export type Verified<T = Wire> = T & { readonly [verifiedBrand]: true }
export type VerifiedRecord = Verified<SignedRecord>
export type CatalogRecord = Verified<CatalogPayload & Envelope>
export type RequestRecord = Verified<RequestPayload & Envelope>
export type StatsRecord = Verified<Stats & Envelope>
export type PolicyRecord = Verified<(Approval | Revocation) & Envelope>
export type ProjectRecord = Verified<ProjectUpsert & Envelope>
export type SealedProjectRecord = Verified<ProjectSealed & Envelope>
export type SealedReviewRecord = Verified<ReviewSealed & Envelope>
export type DeleteRecord = Verified<ProjectDelete & Envelope>
export type ProfileRecord = Verified<Profile & Envelope>
export type GroupRecord = Verified<GroupUpsert & Envelope>
export type GroupDeleteRecord = Verified<GroupDelete & Envelope>
export type MembershipRecord = Verified<GroupMembership & Envelope>
export type ReactionRecord = Verified<Reaction & Envelope>
export type ReviewRecord = Verified<Review & Envelope>
export type ReviewDeleteRecord = Verified<ReviewDelete & Envelope>
export type StatusRecord = Verified<Status & Envelope>
export type StandInRecord = Verified<StandIn & Envelope>
export type StandInNoteRecord = Verified<StandInNote & Envelope>
export type StandInNoteDeleteRecord = Verified<StandInNoteDelete & Envelope>
export type PresenceWire = Verified<PresencePayload & Envelope>
export type AvatarRightsWire = Verified<AvatarRights & Envelope>
export type AvatarBlockRecord = Verified<AvatarBlock & Envelope>
export type LibraryRecord<T extends LibraryPayload = LibraryPayload> = Verified<T & Envelope>
export const validSha256 = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

export const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
export const hasOnly = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).every(key => keys.includes(key))
export const validDid = (value: unknown): value is string =>
  typeof value === 'string' && value.length === 56 && isEd25519DidKey(value)
export const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
export const validCid = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9]+$/.test(value) && value.length >= 32 && value.length <= 128
export const bounded = (value: unknown, max: number, empty = false): value is string =>
  typeof value === 'string' && value.length <= max && (empty || value.trim().length > 0)
const validInteger = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= max
export const validDate = (value: unknown): value is number => validInteger(value, 8_640_000_000_000_000)
export function isHttpUrl(value: unknown): value is string {
  if (!bounded(value, LIMITS.url) || !/^https?:\/\//i.test(value) || /\s/.test(value)) return false
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && !!url.hostname && !url.username && !url.password
  } catch {
    return false
  }
}

export const isHttpsUrl = (value: unknown): value is string => isHttpUrl(value) && /^https:\/\//i.test(value)

export function validProfileLinks(value: unknown, allowEmpty = false): value is ProfileLink[] {
  return Array.isArray(value) && (allowEmpty || value.length > 0) && value.length <= LIMITS.profileLinks
    && value.every(link => isObject(link) && hasOnly(link, ['url', 'label']) && isHttpUrl(link.url)
      && (link.label === undefined || bounded(link.label, LIMITS.profileLinkLabel) && link.label.trim() === link.label))
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export const graphemeCount = (text: string) => [...graphemes.segment(text)].length
export function validHighlights(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= LIMITS.highlights
    && value.every(text => typeof text === 'string' && text.length > 0 && text.trim() === text
      && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text) && graphemeCount(text) <= LIMITS.highlight)
}

function validProjectText(value: Record<string, unknown>, draft: boolean) {
  return bounded(value.title, LIMITS.title, draft) && bounded(value.summary, LIMITS.summary, draft)
    && bounded(value.description, LIMITS.description, true)
}

export function validProjectLanguages({ lang, translations }: Record<string, unknown>, draft = false): boolean {
  if (lang !== undefined && !isLanguage(lang)) return false
  if (translations === undefined) return true
  if (!isObject(translations)) return false
  const entries = Object.entries(translations)
  return entries.length <= 2 && entries.every(([language, text]) =>
    isLanguage(language) && language !== lang && isObject(text)
    && hasOnly(text, ['title', 'summary', 'description']) && validProjectText(text, draft))
}

export function validMediaItem(value: unknown, draft = false): value is MediaItem {
  if (!isObject(value)) return false
  if ('cid' in value) return hasOnly(value, ['cid', 'thumb']) && validCid(value.cid)
    && (value.thumb === undefined || validCid(value.thumb))
  return hasOnly(value, ['url']) && (draft ? bounded(value.url, LIMITS.url) : isHttpsUrl(value.url))
}

export function validMediaList(value: unknown, draft = false): value is MediaItem[] {
  return Array.isArray(value) && value.length <= LIMITS.media && (draft || value.length > 0)
    && value.every(item => validMediaItem(item, draft))
}

export function validRecruitment(value: unknown, draft = false): boolean {
  return isObject(value) && hasOnly(value, draft ? ['enabled', 'roles', 'description', 'contact'] : ['roles', 'description', 'contact'])
    && (!draft || typeof value.enabled === 'boolean')
    && Array.isArray(value.roles) && value.roles.length <= LIMITS.recruitmentRoles
    && value.roles.every(role => bounded(role, LIMITS.recruitmentRole) && role.trim() === role)
    && new Set(value.roles.map(role => role.toLowerCase())).size === value.roles.length
    && bounded(value.description, LIMITS.recruitmentDescription, true)
    && (value.contact === undefined || bounded(value.contact, LIMITS.recruitmentContact, draft)
      && (draft || value.contact.trim() === value.contact))
}

/** Single-line, trimmed, at most LIMITS.statusText user-perceived characters. */
export const validStatusText = (value: unknown): value is string => typeof value === 'string' && value.length > 0
  && value.length <= LIMITS.statusText * 8 && value.trim() === value && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)
  && graphemeCount(value) <= LIMITS.statusText

/** Received presets may come from newer versions and are ignored; local writes use known presets. */
export function validStatusFields(value: Record<string, unknown>, setAt: number, allowUnknownPreset = false): boolean {
  const preset = value.preset === undefined || (allowUnknownPreset
    ? typeof value.preset === 'string' && value.preset.length <= LIMITS.statusPreset && /^[a-z][a-z-]*$/.test(value.preset)
    : validStatusPreset(value.preset))
  const cleared = value.preset === undefined && value.text === undefined
  return preset && (value.text === undefined || validStatusText(value.text))
    && (value.expiresAt === undefined || !cleared && validDate(value.expiresAt) && value.expiresAt > setAt)
}

// Bound both graphemes and UTF-16 units (including pathological combining sequences).
export function validStandInText(value: unknown, max: number, multiline = false): value is string {
  return bounded(value, max * 4) && value.trim() === value
    && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(multiline ? value.replace(/\n/g, '') : value)
    && graphemeCount(value) <= max
}

export function validStandInFields(value: Record<string, unknown>): boolean {
  return typeof value.enabled === 'boolean'
    && (value.persona === undefined || validStandInText(value.persona, LIMITS.standinPersona, true))
    && isObject(value.sources) && hasOnly(value.sources, ['works', 'profile'])
    && typeof value.sources.works === 'boolean' && typeof value.sources.profile === 'boolean'
    && (value.pack === undefined || Array.isArray(value.pack) && value.pack.length <= LIMITS.standinPackLines
      && value.pack.every(line => validStandInText(line, LIMITS.standinPackLine)))
}

export const projectFieldKeys = [
  'title', 'summary', 'description', 'tags', 'kind', 'lang', 'translations', 'url', 'gameUrl',
  'bgmUrl', 'highlights', 'repoUrl', 'thumbnailUrl', 'media', 'groupId', 'recruitment', 'vrchatWorld', 'thumbnailCid', 'contentRating',
  'reviewQuestion',
] as const satisfies readonly (keyof ProjectFields)[]

export function validReviewQuestion(value: unknown, draft = false): boolean {
  // Single-line inputs strip CR and LF, so authors must be able to edit the exact stored value.
  return bounded(value, LIMITS.reviewQuestion, draft) && !/[\r\n]/.test(value) && (draft || value.trim() === value)
}

export function validProjectFields(value: Record<string, unknown>, allowUnknownClassifications = false): boolean {
  return validProjectText(value, false) && validProjectLanguages(value)
    && (allowUnknownClassifications || value.kind === undefined || validProjectKind(value.kind))
    && (value.url === undefined || isHttpUrl(value.url))
    && (value.gameUrl === undefined || isHttpUrl(value.gameUrl))
    && (value.bgmUrl === undefined || isHttpUrl(value.bgmUrl))
    && (value.highlights === undefined || validHighlights(value.highlights))
    && (value.repoUrl === undefined || isHttpUrl(value.repoUrl))
    && Array.isArray(value.tags) && value.tags.length <= LIMITS.tags
    && value.tags.every(tag => bounded(tag, LIMITS.tag) && tag.trim() === tag)
    && new Set(value.tags).size === value.tags.length
    && (value.thumbnailCid === undefined || validCid(value.thumbnailCid))
    && (value.thumbnailUrl === undefined || value.thumbnailCid === undefined && isHttpsUrl(value.thumbnailUrl))
    && (value.media === undefined || validMediaList(value.media))
    && (value.groupId === undefined || validId(value.groupId))
    && (value.recruitment === undefined || validRecruitment(value.recruitment))
    && (value.vrchatWorld === undefined || value.vrchatWorld === true)
    && (value.reviewQuestion === undefined || validReviewQuestion(value.reviewQuestion))
    // Received records may carry ratings from newer clients: they are relayed unchanged and read as all ages.
    && (value.contentRating === undefined
      || (allowUnknownClassifications ? bounded(value.contentRating, 32) : validContentRating(value.contentRating)))
}

export function validGroupFields(value: Record<string, unknown>): boolean {
  return bounded(value.name, LIMITS.groupName) && value.name.trim() === value.name
    && (value.bio === undefined || bounded(value.bio, LIMITS.bio) && value.bio.trim() === value.bio)
    && (value.avatarCid === undefined || validCid(value.avatarCid))
    && Array.isArray(value.members) && value.members.length <= LIMITS.groupMembers
    && value.members.every(validDid) && new Set(value.members).size === value.members.length
}

const base64url = (value: unknown, max: number, min = 1): value is string =>
  typeof value === 'string' && value.length >= min && value.length <= max && /^[A-Za-z0-9_-]+$/.test(value)
const validKeyId = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value)
export const validVersion = (value: unknown): value is string =>
  typeof value === 'string' && /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.test(value)
export const validSkillName = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= LIMITS.skillName && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value)
const optionalId = (value: unknown) => value === undefined || validId(value)
const optionalAgent = (value: unknown) => value === undefined || value === true

export function validThreadBody(value: unknown): value is ThreadBody {
  return isObject(value) && hasOnly(value, ['kind', 'title', 'text', 'projectId', 'agent'])
    && threadKinds.some(kind => kind === value.kind) && bounded(value.title, LIMITS.title)
    && value.title.trim() === value.title && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value.title)
    && bounded(value.text, LIMITS.threadText) && optionalId(value.projectId) && optionalAgent(value.agent)
}
export function validReplyBody(value: unknown): value is ReplyBody {
  return isObject(value) && hasOnly(value, ['text', 'refs', 'agent']) && bounded(value.text, LIMITS.replyText)
    && (value.refs === undefined || Array.isArray(value.refs) && value.refs.length > 0 && value.refs.length <= LIMITS.replyRefs
      && value.refs.every(ref => isObject(ref) && hasOnly(ref, ['n', 'id']) && validInteger(ref.n, 1_000_000) && validId(ref.id)))
    && optionalAgent(value.agent)
}
export function validSkillBody(value: unknown): value is SkillBody {
  return isObject(value) && hasOnly(value, ['name', 'description', 'version', 'sha256', 'size', 'projectId', 'threadId', 'key'])
    && validSkillName(value.name) && bounded(value.description, LIMITS.skillDescription, true) && validVersion(value.version)
    && validSha256(value.sha256) && validInteger(value.size, LIMITS.skillBytes)
    && optionalId(value.projectId) && optionalId(value.threadId) && (value.key === undefined || base64url(value.key, 43, 43))
}
const validSealed = (sealed: unknown, max: number = LIMITS.sealed): sealed is Sealed =>
  isObject(sealed) && hasOnly(sealed, ['groupId', 'keyId', 'iv', 'data'])
    && validId(sealed.groupId) && validKeyId(sealed.keyId) && base64url(sealed.iv, 16, 16) && base64url(sealed.data, max)
/** Cover and gallery images, each with a thumbnail. */
const MAX_PROJECT_FILES = LIMITS.media * 2 + 1
export const projectImageCids = ({ thumbnailCid, media }: Pick<ProjectFields, 'thumbnailCid' | 'media'>): string[] =>
  [...new Set([thumbnailCid, ...(media ?? []).flatMap(item => 'cid' in item ? [item.thumb, item.cid] : [])])].filter(cid => cid !== undefined)
/** Every image must be one of the record's encrypted files, so a sealed work can never point at a readable one. */
export function validSealedProjectBody(value: unknown, record: SealedProjectRecord): value is SealedProjectBody {
  if (!isObject(value) || !hasOnly(value, ['fields', 'keys']) || !isObject(value.fields) || !hasOnly(value.fields, projectFieldKeys)
    || !validProjectFields(value.fields, true)) return false
  const { keys = {} } = value
  const { groupId } = record.sealed
  return isObject(keys) && Object.entries(keys).every(([cid, key]) => validCid(cid) && base64url(key, 43, 43))
    && (groupId === MEMBERS_SCOPE || value.fields.groupId === groupId)
    && projectImageCids(value.fields as ProjectFields).every(cid => Object.hasOwn(keys, cid) && record.files?.includes(cid))
}
export const validSealedReviewBody = (value: unknown): value is SealedReviewBody =>
  isObject(value) && hasOnly(value, ['text']) && bounded(value.text, LIMITS.review)
/** Exactly one of a public body and a sealed one. */
function validScope(value: Record<string, unknown>, validBody: (body: unknown) => boolean): boolean {
  const { body, sealed } = value
  if (sealed === undefined) return validBody(body)
  return body === undefined && validSealed(sealed)
}

const envelopeKeys = ['v', 'type', 'roomId', 'fromId', 'signature', 'delegation']
const encoder = new TextEncoder()
function validate(value: unknown, recordsOnly = false): value is Wire {
  if (!isObject(value) || value.v !== 1 || value.roomId !== GLOBAL_ROOM_ID || !validDid(value.fromId)
    || !isSignature(value.signature)) return false
  const fields = (...keys: string[]) => hasOnly(value, [...envelopeKeys, ...keys])
  switch (value.type) {
    case 'gdmw:project-upsert':
      return fields('projectId', 'createdAt', 'updatedAt', 'rev', ...projectFieldKeys)
        && validId(value.projectId) && validDate(value.createdAt) && validDate(value.updatedAt)
        // Preserve unknown signed values for verification and relay; category
        // consumers ignore them. Locally authored fields are validated strictly.
        && value.updatedAt >= value.createdAt && validInteger(value.rev, Number.MAX_SAFE_INTEGER) && validProjectFields(value, true)
    case 'gdmw:project-sealed':
      return fields('projectId', 'createdAt', 'updatedAt', 'rev', 'files', 'sealed')
        && validId(value.projectId) && validDate(value.createdAt) && validDate(value.updatedAt)
        && value.updatedAt >= value.createdAt && validInteger(value.rev, Number.MAX_SAFE_INTEGER) && validSealed(value.sealed, LIMITS.sealedProject)
        && (value.files === undefined || Array.isArray(value.files) && value.files.length > 0 && value.files.length <= MAX_PROJECT_FILES
          && value.files.every(validCid) && new Set(value.files).size === value.files.length)
    case 'gdmw:project-delete':
      return fields('projectId', 'deletedAt') && validId(value.projectId) && validDate(value.deletedAt)
    case 'gdmw:approval':
      return fields('subject', 'role', 'issuedAt', 'expiresAt', 'note', 'requestSignature')
        && validDid(value.subject) && (value.role === 'admin' || value.role === 'member')
        && validDate(value.issuedAt) && (value.expiresAt === undefined || validDate(value.expiresAt) && value.expiresAt > value.issuedAt)
        && (value.note === undefined || bounded(value.note, LIMITS.note, true))
        && (value.requestSignature === undefined || isSignature(value.requestSignature))
    case 'gdmw:revocation':
      return fields('subject', 'revokedAt') && validDid(value.subject) && validDate(value.revokedAt)
    case 'gdmw:profile':
      return fields('displayName', 'bio', 'avatarCid', 'links', 'updatedAt') && bounded(value.displayName, LIMITS.displayName)
        && value.displayName.trim() === value.displayName && validDate(value.updatedAt)
        && (value.bio === undefined || bounded(value.bio, LIMITS.bio) && value.bio.trim() === value.bio)
        && (value.avatarCid === undefined || validCid(value.avatarCid))
        && (value.links === undefined || validProfileLinks(value.links))
    case 'gdmw:group-upsert':
      return fields('groupId', 'createdAt', 'updatedAt', 'rev', 'name', 'bio', 'avatarCid', 'members')
        && validId(value.groupId) && validDate(value.createdAt) && validDate(value.updatedAt)
        && value.updatedAt >= value.createdAt && validInteger(value.rev, Number.MAX_SAFE_INTEGER) && validGroupFields(value)
    case 'gdmw:group-delete':
      return fields('groupId', 'deletedAt') && validId(value.groupId) && validDate(value.deletedAt)
    case 'gdmw:group-membership':
      return fields('groupId', 'joined', 'updatedAt') && validId(value.groupId) && typeof value.joined === 'boolean'
        && validDate(value.updatedAt)
    case 'gdmw:reaction':
      return fields('projectId', 'emoji', 'active', 'updatedAt') && validId(value.projectId)
        && validEmoji(value.emoji) && typeof value.active === 'boolean' && validDate(value.updatedAt)
    case 'gdmw:review':
      return fields('projectId', 'reviewId', 'text', 'createdAt', 'updatedAt')
        && validId(value.projectId) && validId(value.reviewId) && bounded(value.text, LIMITS.review)
        && validDate(value.createdAt) && validDate(value.updatedAt) && value.updatedAt >= value.createdAt
    case 'gdmw:review-sealed':
      return fields('projectId', 'reviewId', 'createdAt', 'updatedAt', 'sealed')
        && validId(value.projectId) && validId(value.reviewId) && validSealed(value.sealed)
        && validDate(value.createdAt) && validDate(value.updatedAt) && value.updatedAt >= value.createdAt
    case 'gdmw:review-delete':
      return fields('projectId', 'reviewId', 'author', 'deletedAt')
        && validId(value.projectId) && validId(value.reviewId) && validDid(value.author) && validDate(value.deletedAt)
    case 'gdmw:status':
      return fields('preset', 'text', 'setAt', 'expiresAt') && validDate(value.setAt) && validStatusFields(value, value.setAt, true)
    case 'gdmw:standin':
      return fields('enabled', 'persona', 'sources', 'pack', 'updatedAt') && validDate(value.updatedAt) && validStandInFields(value)
    case 'gdmw:standin-note':
      return fields('subject', 'text', 'projectId', 'createdAt') && validDid(value.subject)
        && validStandInText(value.text, LIMITS.standinNote) && validDate(value.createdAt)
        && (value.projectId === undefined || validId(value.projectId))
    case 'gdmw:standin-note-delete':
      return fields('subject', 'noteSignature', 'deletedAt') && validDid(value.subject)
        && isSignature(value.noteSignature) && validDate(value.deletedAt)
    case 'gdmw:library-thread':
      return fields('threadId', 'createdAt', 'body', 'sealed') && validId(value.threadId) && validDate(value.createdAt)
        && validScope(value, validThreadBody)
    case 'gdmw:library-reply':
      return fields('threadId', 'replyId', 'createdAt', 'body', 'sealed') && validId(value.threadId) && validId(value.replyId)
        && validDate(value.createdAt) && validScope(value, validReplyBody)
    case 'gdmw:library-skill':
      return fields('skillId', 'file', 'createdAt', 'updatedAt', 'rev', 'body', 'sealed') && validId(value.skillId) && validCid(value.file)
        && validDate(value.createdAt) && validDate(value.updatedAt) && value.updatedAt >= value.createdAt
        && validInteger(value.rev, Number.MAX_SAFE_INTEGER)
        // A file key next to a public body would only pretend to protect the file.
        && validScope(value, body => validSkillBody(body) && body.key === undefined)
    case 'gdmw:library-delete':
      return fields('item', 'id', 'author', 'deletedAt') && libraryItems.some(item => item === value.item)
        && validId(value.id) && validDid(value.author) && validDate(value.deletedAt)
    case 'gdmw:library-mark':
      return fields('mark', 'id', 'active', 'updatedAt') && libraryMarks.some(mark => mark === value.mark)
        && validId(value.id) && typeof value.active === 'boolean' && validDate(value.updatedAt)
    case 'gdmw:library-key':
      return fields('key', 'updatedAt') && base64url(value.key, 43, 43) && validDate(value.updatedAt)
    case 'gdmw:library-grant':
      return fields('groupId', 'keyId', 'epk', 'wraps', 'createdAt') && validId(value.groupId) && validKeyId(value.keyId)
        && base64url(value.epk, 43, 43) && validDate(value.createdAt)
        && Array.isArray(value.wraps) && value.wraps.length > 0 && value.wraps.length <= LIMITS.grantWraps
        && value.wraps.every(wrap => isObject(wrap) && hasOnly(wrap, ['to', 'box']) && validDid(wrap.to) && base64url(wrap.box, 64, 64))
    case 'gdmw:avatar-rights':
      return !recordsOnly && fields('peerId', 'sentAt', 'sha256', 'cleared', 'standinVrm', 'attested')
        && bounded(value.peerId, 128) && validDate(value.sentAt)
        && typeof value.standinVrm === 'boolean' && typeof value.attested === 'boolean'
        && (value.sha256 === undefined ? !value.standinVrm && !value.attested && (value.cleared === undefined || value.cleared === true)
          : validSha256(value.sha256) && value.cleared === undefined)
    case 'gdmw:avatar-block':
      return fields('cid', 'sha256', 'reason', 'blockedAt') && validDate(value.blockedAt)
        && (value.sha256 === undefined ? typeof value.cid === 'string' && /^[A-Za-z0-9:_-]{1,84}$/.test(value.cid)
          : validSha256(value.sha256) && value.cid === undefined)
        && (value.reason === undefined || bounded(value.reason, LIMITS.note))
    case 'gdmw:presence':
      // Preserve bounded future activity tokens for signature verification; the store displays them as online.
      return !recordsOnly && fields('activity', 'since', 'sentAt', 'projectId')
        && typeof value.activity === 'string' && value.activity.length <= 32 && /^[a-z][a-z-]*$/.test(value.activity)
        && validDate(value.since) && validDate(value.sentAt) && value.since <= value.sentAt
        && (value.projectId === undefined || value.activity !== 'online' && validId(value.projectId))
    case 'gdmw:approval-request':
      return fields('displayName', 'message', 'requestedAt') && bounded(value.displayName, LIMITS.displayName)
        && bounded(value.message, LIMITS.request, true) && validDate(value.requestedAt)
    case 'gdmw:request-reject':
      return fields('subject', 'requestSignature', 'rejectedAt') && validDid(value.subject)
        && isSignature(value.requestSignature) && validDate(value.rejectedAt)
    case 'gdmw:stats': {
      if (!fields('day', 'views', 'updatedAt') || !validDate(value.updatedAt) || !isObject(value.views)) return false
      const at = parseStatsDay(value.day)
      if (!(value.updatedAt >= at - CLOCK_SKEW_MS && value.updatedAt < at + DAY_MS + CLOCK_SKEW_MS)) return false
      const views = Object.entries(value.views)
      return views.length > 0 && views.length <= LIMITS.statsProjects
        && views.every(([id, flags]) => validId(id) && validInteger(flags, 7))
    }
    case 'gdmw:sync-digest':
    case 'gdmw:sync-want':
      return !recordsOnly && (value.type === 'gdmw:sync-digest' ? fields('keys', 'statsDays') : fields('keys'))
        && Array.isArray(value.keys) && value.keys.length <= LIMITS.syncKeys
        && value.keys.every(isSignature)
        && (value.statsDays === undefined || Array.isArray(value.statsDays) && value.statsDays.length === value.keys.length
          && value.statsDays.every(day => Number.isFinite(parseStatsDay(day))))
    case 'gdmw:sync-records':
      return !recordsOnly && fields('records') && Array.isArray(value.records)
        && value.records.length > 0 && value.records.length <= LIMITS.syncRecords
        && value.records.every(record => validate(record, true))
    case 'gdmw:vault-config': {
      const cfg = value.config
      return !recordsOnly && fields('config', 'configuredAt')
        && (value.configuredAt === undefined || validDate(value.configuredAt))
        && isObject(cfg) && hasOnly(cfg, ['mode', 'room', 'rev', 'by'])
        && cfg.by === value.fromId && validInteger(cfg.rev, Number.MAX_SAFE_INTEGER)
        && (cfg.mode === 'custom' ? typeof cfg.room === 'string' && /^[A-Za-z0-9_./:-]{1,96}$/.test(cfg.room)
          : (cfg.mode === 'off' || cfg.mode === 'auto') && cfg.room === '')
    }
    default:
      return false
  }
}

export function signedTime(wire: Wire): number | undefined {
  switch (wire.type) {
    case 'gdmw:project-upsert':
    case 'gdmw:project-sealed':
    case 'gdmw:review-sealed':
    case 'gdmw:stats':
    case 'gdmw:profile':
    case 'gdmw:group-upsert':
    case 'gdmw:reaction':
    case 'gdmw:review':
    case 'gdmw:standin':
    case 'gdmw:library-skill':
    case 'gdmw:library-mark':
    case 'gdmw:library-key':
    case 'gdmw:group-membership': return wire.updatedAt
    case 'gdmw:library-thread':
    case 'gdmw:library-reply':
    case 'gdmw:library-grant':
    case 'gdmw:standin-note': return wire.createdAt
    case 'gdmw:library-delete':
    case 'gdmw:standin-note-delete':
    case 'gdmw:project-delete':
    case 'gdmw:review-delete':
    case 'gdmw:group-delete': return wire.deletedAt
    case 'gdmw:approval': return wire.issuedAt
    case 'gdmw:status': return wire.setAt
    case 'gdmw:avatar-block': return wire.blockedAt
    case 'gdmw:avatar-rights':
    case 'gdmw:presence': return wire.sentAt
    case 'gdmw:revocation': return wire.revokedAt
    case 'gdmw:approval-request': return wire.requestedAt
    case 'gdmw:request-reject': return wire.rejectedAt
    case 'gdmw:vault-config': return wire.configuredAt
    default: return undefined
  }
}

const resolvedPeople = new WeakMap<Wire, string>()
export const personId = (wire: Verified): string => resolvedPeople.get(wire) ?? wire.fromId

type Opened<T extends SealedProjectRecord | SealedReviewRecord> = Omit<T, 'type' | 'sealed' | 'files'>
function opened<T extends SealedProjectRecord | SealedReviewRecord, R extends Verified>(record: T, build: (envelope: Opened<T>) => object): R {
  const envelope: Record<string, unknown> = { ...record }
  for (const key of ['type', 'sealed', 'files']) delete envelope[key]
  const readable = build(envelope as Opened<T>) as R
  resolvedPeople.set(readable, personId(record))
  return readable
}
/**
 * The readable form of a sealed record, for this device only: it keeps the signature of the sealed
 * record as its identity, so it does not verify as a public record and is never stored or sent.
 */
export const openedProject = (record: SealedProjectRecord, fields: SealedProjectBody['fields']): ProjectRecord =>
  opened(record, envelope => ({ ...fields, ...envelope, type: 'gdmw:project-upsert', visibility: record.sealed.groupId === MEMBERS_SCOPE ? 'members' : 'group' }))
export const openedReview = (record: SealedReviewRecord, { text }: SealedReviewBody): ReviewRecord =>
  opened(record, envelope => ({ ...envelope, type: 'gdmw:review', text }))

function readVerified(value: unknown, recordsOnly: boolean, now: number): Verified | undefined {
  try {
    if (!validate(value, recordsOnly)) return undefined
    if (value.type === 'gdmw:stats' && !retainedStatsDay(value.day, now)) return undefined
    if ((value.type === 'gdmw:presence' || value.type === 'gdmw:avatar-rights') && (value.sentAt <= now - PRESENCE_TTL_MS
      || encoder.encode(JSON.stringify(value)).byteLength > PRESENCE_MAX_BYTES)) return undefined
    const at = signedTime(value)
    if (at !== undefined) {
      if (at > now + CLOCK_SKEW_MS) return undefined
      const maxBytes = value.type === 'gdmw:stats' ? LIMITS.statsBytes : LIMITS.recordBytes
      if (value.type !== 'gdmw:vault-config' && encoder.encode(JSON.stringify(value)).byteLength > maxBytes) return undefined
    }
    if (!verifyWire(value)) return undefined
    // Older vault configs have no signed time. Sync envelopes are ephemeral.
    const delegationTime = value.type === 'gdmw:vault-config' ? at : at ?? now
    const delegation = value.delegation
    const person = delegationTime !== undefined && verifyDelegationSync(delegation, value.fromId, delegationTime)
      ? delegation.root : value.fromId
    resolvedPeople.set(value, person)
    return value as Verified
  } catch {
    return undefined
  }
}

export function readWire(value: unknown, now = Date.now()): Verified | undefined {
  return readVerified(value, false, now)
}
export function readRecord(value: unknown, now = Date.now()): VerifiedRecord | undefined {
  return readVerified(value, true, now) as VerifiedRecord | undefined
}
export function isLibrary(record: Wire): record is LibraryPayload & Envelope {
  return record.type.startsWith('gdmw:library-')
}
export function isCatalog(record: Wire): record is CatalogPayload & Envelope {
  return record.type === 'gdmw:project-upsert' || record.type === 'gdmw:project-delete'
    || record.type === 'gdmw:project-sealed' || record.type === 'gdmw:review-sealed'
    || record.type === 'gdmw:approval' || record.type === 'gdmw:revocation' || record.type === 'gdmw:profile'
    || record.type === 'gdmw:group-upsert' || record.type === 'gdmw:group-delete' || record.type === 'gdmw:group-membership'
    || isReaction(record) || record.type === 'gdmw:status' || record.type === 'gdmw:standin'
    || record.type === 'gdmw:standin-note' || record.type === 'gdmw:standin-note-delete' || record.type === 'gdmw:avatar-block'
    || isLibrary(record)
}
export function isReaction(record: Wire): record is (Reaction | Review | ReviewDelete) & Envelope {
  return record.type === 'gdmw:reaction' || record.type === 'gdmw:review' || record.type === 'gdmw:review-delete'
}
export function isRecord(wire: Verified): wire is VerifiedRecord {
  return isCatalog(wire) || wire.type === 'gdmw:approval-request' || wire.type === 'gdmw:request-reject' || wire.type === 'gdmw:stats'
}

export async function makeWire<T extends WirePayload>(identity: DidIdentity, payload: T): Promise<Verified<T & Envelope>> {
  const delegation = await loadDelegationFor(identity.did)
  const fields = {
    ...payload, v: 1, roomId: GLOBAL_ROOM_ID, fromId: identity.did,
    ...(payload.type === 'gdmw:vault-config' && delegation && { configuredAt: payload.configuredAt ?? Date.now() }),
  }
  const wire = readWire(await signWireWithDelegation(fields, identity, delegation))
  if (!wire) throw new Error('入力内容と署名を確認してください。')
  return wire as unknown as Verified<T & Envelope>
}

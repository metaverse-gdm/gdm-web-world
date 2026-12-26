// 感想到達率、承認までの時間、承認後の初回行動を数える。定義は docs/first-action-baseline.md。
// 戻り値は件数と時間だけで、DID、名前、本文、作品 ID を含めない。
import { computeAuthorizations } from '../../src/lib/authz'
import { deriveCatalog } from '../../src/lib/catalogStore'
import { feedbackReach, rate, WINDOW_MS } from './metrics'
import { isCatalog, personId, signedTime } from '../../src/lib/wires'
import type { CatalogRecord, PolicyRecord, VerifiedRecord } from '../../src/lib/wires'

const MINUTE = 60_000
export { WINDOW_MS }

export type Options = {
  roots: readonly string[]
  /** この時刻より後の記録は無かったものとして数える。 */
  asOf: number
  /** 初回承認・初回登録の対象期間（from 以上 until 未満）。 */
  from?: number
  until?: number
}
type Kind = 'post' | 'feedback' | 'reaction' | 'group'
type Action = { kind: Kind; at: number }

function spread(values: readonly number[]) {
  if (!values.length) return { count: 0 }
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
  const minutes = (ms: number) => Math.round(ms / MINUTE * 10) / 10
  return { count: sorted.length, medianMinutes: minutes(median), minMinutes: minutes(sorted[0]), maxMinutes: minutes(sorted.at(-1)!) }
}

function actionOf(record: VerifiedRecord): Action | undefined {
  // 編集は初回の行動ではないので、作品は最初の版だけを数える。
  if (record.type === 'gdmw:project-upsert' || record.type === 'gdmw:project-sealed') {
    return record.rev === 1 ? { kind: 'post', at: record.createdAt } : undefined
  }
  if (record.type === 'gdmw:review' || record.type === 'gdmw:review-sealed') return { kind: 'feedback', at: record.createdAt }
  if (record.type === 'gdmw:reaction') return record.active ? { kind: 'reaction', at: record.updatedAt } : undefined
  if (record.type === 'gdmw:group-upsert') return record.rev === 1 ? { kind: 'group', at: record.createdAt } : undefined
  if (record.type === 'gdmw:group-membership') return record.joined ? { kind: 'group', at: record.updatedAt } : undefined
}

export function summarize(history: readonly VerifiedRecord[], options: Options) {
  const { roots, asOf, from = -Infinity, until = Infinity } = options
  const records = history.filter(record => (signedTime(record) ?? Infinity) <= asOf)
  const policy = records.filter((record): record is PolicyRecord & VerifiedRecord =>
    record.type === 'gdmw:approval' || record.type === 'gdmw:revocation')
  const requests = new Map(records.flatMap(record =>
    record.type === 'gdmw:approval-request' && record.requestedAt <= asOf ? [[record.signature, record] as const] : []))
  const roles = new Map<number, ReturnType<typeof computeAuthorizations>>()
  const roleAt = (did: string, at: number) => {
    if (!roles.has(at)) roles.set(at, computeAuthorizations(policy, roots, at))
    return roles.get(at)!.get(did)
  }

  // 1 人につき、署名された時点で有効だった最初の承認だけを使う。役割の変更や再承認は数えない。
  const first = new Map<string, Extract<PolicyRecord, { type: 'gdmw:approval' }>>()
  for (const record of policy) {
    if (record.type !== 'gdmw:approval' || roots.includes(record.subject) || !roleAt(record.subject, record.issuedAt)) continue
    const previous = first.get(record.subject)
    if (!previous || record.issuedAt < previous.issuedAt) first.set(record.subject, record)
  }
  const cohort = [...first.values()].filter(({ issuedAt }) => issuedAt >= from && issuedAt < until)

  const waits: number[] = []
  let withoutRequest = 0
  let requestMissing = 0
  for (const approval of cohort) {
    if (!approval.requestSignature) { withoutRequest++; continue }
    const request = requests.get(approval.requestSignature)
    if (request && personId(request) === approval.subject && request.requestedAt <= approval.issuedAt) waits.push(approval.issuedAt - request.requestedAt)
    else requestMissing++
  }

  const closed = new Set(policy.flatMap(record =>
    record.type === 'gdmw:approval' && record.requestSignature ? [record.requestSignature] : []))
  const rejections = new Map<string, number>()
  for (const record of records) {
    if (record.type !== 'gdmw:request-reject' || record.rejectedAt > asOf || roleAt(personId(record), record.rejectedAt) !== 'admin') continue
    const request = requests.get(record.requestSignature)
    if (!request || personId(request) !== record.subject) continue
    closed.add(record.requestSignature)
    const wait = record.rejectedAt - request.requestedAt
    rejections.set(record.requestSignature, Math.min(wait, rejections.get(record.requestSignature) ?? wait))
  }
  const pending = [...requests.values()].filter(request =>
    !closed.has(request.signature) && !roleAt(personId(request), asOf)).length

  const catalog = deriveCatalog(records.filter((r): r is CatalogRecord => isCatalog(r)), roots, asOf)
  const works = new Map([...catalog.owners].map(([id, record]) => [id, {
    author: personId(record), createdAt: record.createdAt,
    live: catalog.projects.has(id) || !!catalog.sealed?.projects.has(id),
    deleted: catalog.tombstones.has(id),
  }] as const))
  // 到達は現在の表示件数ではなく、送った時点の履歴で判定する。
  const responses = records.flatMap(record => {
    if (record.type !== 'gdmw:review' && record.type !== 'gdmw:review-sealed'
      && !(record.type === 'gdmw:reaction' && record.active)) return []
    const at = record.type === 'gdmw:reaction' ? record.updatedAt : record.createdAt
    const actor = personId(record)
    const role = roleAt(actor, at)
    return [{ projectId: record.projectId, actor, at, admin: role === 'admin', authorized: !!role }]
  })
  const actions = new Map<string, Action[]>()
  for (const record of records) {
    const action = actionOf(record)
    if (!action || action.at > asOf) continue
    const did = personId(record)
    actions.set(did, [...actions.get(did) ?? [], action])
  }
  const mature = cohort.filter(({ issuedAt }) => issuedAt + WINDOW_MS <= asOf)
  const count = (kinds: readonly Kind[]) => {
    const delays = mature.flatMap(({ subject, issuedAt }) => {
      const times = (actions.get(subject) ?? [])
        .filter(({ kind, at }) => kinds.includes(kind) && at >= issuedAt && at <= issuedAt + WINDOW_MS)
        .map(({ at }) => at - issuedAt)
      return times.length ? [Math.min(...times)] : []
    })
    return { people: delays.length, of: mature.length, rate: rate(delays.length, mature.length), delay: spread(delays) }
  }

  return {
    feedbackReach: feedbackReach(works, responses, [...catalog.groups.values()].map(group => group.members), options),
    approved: cohort.length,
    outsidePeriod: first.size - cohort.length,
    approvalWait: { ...spread(waits), withoutRequest, requestMissing },
    rejectionWait: spread([...rejections.values()]),
    pendingRequests: pending,
    notYetSevenDays: cohort.length - mature.length,
    firstAction: {
      postOrFeedback: count(['post', 'feedback']),
      post: count(['post']),
      feedback: count(['feedback']),
      withReaction: count(['post', 'feedback', 'reaction']),
      withReactionAndGroup: count(['post', 'feedback', 'reaction', 'group']),
    },
  }
}

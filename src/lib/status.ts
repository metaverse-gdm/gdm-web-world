/**
 * Member-authored statuses (`gdmw:status`). Kept apart from profiles so the
 * profile record and identity adapter stay unchanged.
 */
import { useEffect, useState } from 'preact/hooks'
import type { Catalog } from './catalogStore'
import { DAY_MS } from './delegation'
import type { Runtime } from './runtime'
import { graphemeCount, LIMITS, statusPresets, validStatusPreset, validStatusText } from './wires'
import type { StatusPreset, StatusRecord } from './wires'

export { statusPresets }
export type { StatusPreset }
export const STATUS_TEXT_MAX = LIMITS.statusText
export const statusExpiries = ['today', 'week', 'none'] as const
export type StatusExpiry = typeof statusExpiries[number]
export type MemberStatus = { preset?: StatusPreset; text?: string; setAt: number; expiresAt?: number }
export type StatusInput = { preset?: StatusPreset; text?: string; expiry: StatusExpiry }

/** Collapses newlines and other whitespace runs to one space, then trims. */
export const normalizeStatusText = (value: string) => value.replace(/[\s\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim()
export const statusTextLength = (value: string) => graphemeCount(normalizeStatusText(value))

/** A shown status: unexpired, with a known preset and/or text. Unknown future presets fall back to text only. */
export function statusFromRecord(record: StatusRecord | undefined, now: number): MemberStatus | undefined {
  if (!record || record.expiresAt !== undefined && record.expiresAt <= now) return undefined
  const preset = validStatusPreset(record.preset) ? record.preset : undefined
  if (!preset && record.text === undefined) return undefined
  return {
    ...(preset && { preset }), ...(record.text !== undefined && { text: record.text }),
    setAt: record.setAt, ...(record.expiresAt !== undefined && { expiresAt: record.expiresAt }),
  }
}

/** Only currently approved members' statuses are shown. */
export function memberStatus(catalog: Pick<Catalog, 'roles' | 'statuses'>, did: string, now: number) {
  return catalog.roles.get(did) ? statusFromRecord(catalog.statuses.get(did), now) : undefined
}

/** The next time a shown status expires, to re-render then. */
export function nextStatusExpiry(catalog: Pick<Catalog, 'statuses'>, now: number): number | undefined {
  let next: number | undefined
  for (const { expiresAt } of catalog.statuses.values()) {
    if (expiresAt !== undefined && expiresAt > now && (next === undefined || expiresAt < next)) next = expiresAt
  }
  return next
}

/** `today` ends at local midnight. */
export function statusExpiresAt(expiry: StatusExpiry, now: number): number | undefined {
  if (expiry === 'none') return undefined
  if (expiry === 'week') return now + 7 * DAY_MS
  const end = new Date(now)
  end.setHours(24, 0, 0, 0)
  return end.getTime()
}

/** The editor choice that best matches an existing status (defaults to today). */
export function statusExpiryChoice(status: MemberStatus | undefined, now: number): StatusExpiry {
  if (!status) return 'today'
  if (status.expiresAt === undefined) return 'none'
  return status.expiresAt <= statusExpiresAt('today', now)! ? 'today' : 'week'
}

type StatusWriter = Pick<Runtime, 'setStatus'>

export const clearMyStatus = (runtime: StatusWriter) => runtime.setStatus({})

/** Sets the signed-in member's status; no preset and no text clears it. */
export async function setMyStatus(runtime: StatusWriter, input: StatusInput, now = Date.now()) {
  const text = normalizeStatusText(input.text ?? '')
  if (text && !validStatusText(text) || input.preset !== undefined && !validStatusPreset(input.preset)) {
    throw new Error('入力内容を確認してください。')
  }
  if (!input.preset && !text) return clearMyStatus(runtime)
  const expiresAt = statusExpiresAt(input.expiry, now)
  await runtime.setStatus({
    ...(input.preset && { preset: input.preset }), ...(text && { text }), ...(expiresAt !== undefined && { expiresAt }),
  })
}

/** Re-renders on runtime changes and when the next status expires; returns the render time. */
export function useStatusClock(runtime: Pick<Runtime, 'getCatalog' | 'subscribe'>) {
  const [, tick] = useState(0)
  useEffect(() => runtime.subscribe(() => tick(value => value + 1)), [runtime])
  const now = Date.now()
  const next = nextStatusExpiry(runtime.getCatalog(), now)
  useEffect(() => {
    if (next === undefined) return
    const timer = setTimeout(() => tick(value => value + 1), Math.min(Math.max(next - Date.now(), 0) + 50, 2_147_483_647))
    return () => clearTimeout(timer)
  }, [next])
  return now
}

export function useMemberStatus(did: string, runtime: Pick<Runtime, 'getCatalog' | 'subscribe'>) {
  const now = useStatusClock(runtime)
  return memberStatus(runtime.getCatalog(), did, now)
}

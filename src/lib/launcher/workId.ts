import { validId } from '../wires'
import { legacyUrlKey, normalizeUrlKey } from './homeUrl'

/** Personal shortcuts may be longer than the URLs published in the catalog. */
export const MAX_HOME_URL = 2048
// Percent encoding can make a normalized key longer than the address it came from.
const MAX_URL_KEY = MAX_HOME_URL * 3
const PREFIX = 'url:'

/** An address a HOME shortcut may open: http(s), a host and no embedded credentials. */
export function isHomeUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_HOME_URL || !/^https?:\/\//i.test(value) || /\s/.test(value)) return false
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && !!url.hostname && !url.username && !url.password
  } catch {
    return false
  }
}

/** The work ID of anything outside the GDM catalog; catalog works use their project ID. */
export const urlWorkId = (url: string) => `${PREFIX}${normalizeUrlKey(url)}`

export const isUrlWorkId = (value: unknown): value is string => typeof value === 'string' && value.startsWith(PREFIX)
  && value.length > PREFIX.length && value.length <= PREFIX.length + MAX_URL_KEY && !/[\s\p{Cc}]/u.test(value)

export const validWorkId = (value: unknown): value is string => validId(value) || isUrlWorkId(value)

/** Whether a work ID names this address, including IDs stored under the old, coarser key. */
export const workIdMatchesUrl = (workId: string, url: string) =>
  workId === urlWorkId(url) || workId === `${PREFIX}${legacyUrlKey(url)}`

/** The normalized address inside a URL work ID. */
export const urlKeyOf = (workId: string) => workId.slice(PREFIX.length)

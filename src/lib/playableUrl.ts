import { isMistlSite } from './mistlSite'
import { isHttpUrl } from './wires'

export function isPlayableUrl(url: unknown): url is string {
  return isHttpUrl(url) && !isMistlSite(url)
}

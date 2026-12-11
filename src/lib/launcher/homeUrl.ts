// Ported from tik-choco/tc-home src/utils/site.ts. Duplicate detection differs: TC Home's key is
// coarser, so anything TC Home kept apart stays apart here.
export function safeHostname(input: string) {
  try {
    return new URL(input).hostname
  } catch {
    return input.replace(/^https?:\/\//i, '').split('/')[0] || input
  }
}

export function normalizeUrl(input: string) {
  const trimmed = input.trim()
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return `https://${trimmed}`
}

export function validateWebsiteAddress(input: string) {
  const trimmed = input.trim()
  if (!trimmed) return { error: 'empty' } as const
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) return { error: 'invalid' } as const
  const url = normalizeUrl(trimmed)
  if (/\s|\\/.test(trimmed) || !/^https?:\/\/[^/?#]/i.test(url)) return { error: 'invalid' } as const
  try {
    return { url: new URL(url) } as const
  } catch {
    return { error: 'invalid' } as const
  }
}

/** The identity of an address. Ignores the scheme, trailing slashes and host case; port, path case, query and fragment count. */
export function normalizeUrlKey(url: string) {
  try {
    const p = new URL(url)
    return `${p.host}${p.pathname.replace(/\/+$/, '')}${p.search}${p.hash}`
  } catch {
    return url.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')
  }
}

/** The key TC Home and GDM World ≤976e673 used; only for recognizing old `url:` work IDs. */
export function legacyUrlKey(url: string) {
  try {
    const p = new URL(url)
    const path = p.pathname.replace(/\/+$/, '')
    return `${p.hostname}${path}${p.search}`.toLowerCase()
  } catch {
    return url.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase()
  }
}

export function makeTitle(hostname: string) {
  return hostname.replace(/^www\./i, '').split('.')[0] || 'Site'
}

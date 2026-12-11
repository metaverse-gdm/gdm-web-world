// Ported from tik-choco/tc-home src/utils/site.ts. Keep the URL rules identical
// so shortcuts moved from TC Home compare the same way.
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

// ignores protocol, trailing slashes, case
export function normalizeUrlKey(url: string) {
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

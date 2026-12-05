import { statSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'vite'
import { expect, it, vi } from 'vitest'

it('loads the production entry assets under the public worlds path', async () => {
  const page = new URL('https://example.test/worlds/')
  vi.stubEnv('VITE_BASE_PATH', page.pathname)
  try {
    const result = await build({ logLevel: 'silent', build: { write: false, reportCompressedSize: false } })
    if (!('output' in result)) throw new Error('Expected a single client build')
    const files = new Map(result.output.map(file => [file.fileName, file]))
    const html = files.get('index.html')
    if (html?.type !== 'asset') throw new Error('Expected built index.html')
    const doc = new DOMParser().parseFromString(String(html.source), 'text/html')

    const required = ['script[type="module"][src]', 'link[rel="stylesheet"]', 'link[rel="manifest"]', 'link[rel="icon"]']
    for (const selector of required) {
      expect(doc.querySelector(selector), selector).not.toBeNull()
    }

    const assets = [...required, 'link[rel="modulepreload"]', 'link[rel="apple-touch-icon"]']
    for (const element of doc.querySelectorAll(assets.join(', '))) {
      const attribute = element.localName === 'script' ? 'src' : 'href'
      const url = new URL(element.getAttribute(attribute) ?? '', page)
      expect(url.origin).toBe(page.origin)
      expect(url.pathname.startsWith(page.pathname), url.pathname).toBe(true)
      const file = url.pathname.slice(page.pathname.length)
      const present = files.has(file) || statSync(join('public', file), { throwIfNoEntry: false })?.isFile()
      expect(present, url.pathname).toBe(true)
    }
  } finally {
    vi.unstubAllEnvs()
  }
}, 60_000)

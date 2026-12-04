/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { URL } from 'node:url'
import { expect, it } from 'vitest'

it('links a standalone app manifest with two home-screen icons', () => {
  const html = readFileSync('index.html', 'utf8')
  const href = html.match(/<link rel="manifest" href="%BASE_URL%([^"]+)"/)?.[1]
  expect(href).toBe('manifest.webmanifest')

  const manifest = JSON.parse(readFileSync(`public/${href}`, 'utf8'))
  expect(manifest).toMatchObject({
    name: 'GDM World',
    short_name: 'GDM World',
    display: 'standalone',
    theme_color: expect.stringMatching(/^#[0-9a-f]{6}$/i),
  })

  const base = 'https://example.test/worlds/'
  const manifestUrl = new URL(href ?? '', base)
  expect(new URL(manifest.start_url, manifestUrl).href).toBe(base)
  expect(new URL(manifest.scope, manifestUrl).href).toBe(base)

  for (const size of [192, 512]) {
    const src = `brand-icon-${size}.png`
    expect(manifest.icons).toContainEqual(expect.objectContaining({
      src,
      sizes: `${size}x${size}`,
      type: 'image/png',
    }))
    const png = readFileSync(`public/${src}`)
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size])
  }
})

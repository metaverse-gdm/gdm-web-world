import { expect, it } from 'vitest'
import { profileLinkService } from './profileLinks'
import { validProfileLinks } from './wires'

it.each([
  ['https://x.com/user', 'X / Twitter', 'socialX'],
  ['https://mobile.twitter.com/user', 'X / Twitter', 'socialX'],
  ['https://bsky.app/profile/user', 'Bluesky', 'butterfly'],
  ['https://github.com/user', 'GitHub', 'repo'],
  ['https://youtu.be/a', 'YouTube', 'video'],
  ['https://studio.itch.io', 'itch.io', 'gamepad'],
  ['https://store.steampowered.com/app/1', 'Steam', 'gamepad'],
  ['https://studio.booth.pm', 'BOOTH', 'store'],
  ['https://www.pixiv.net/users/1', 'pixiv', 'image'],
  ['https://instagram.com/user', 'Instagram', 'camera'],
  ['https://www.tiktok.com/@user', 'TikTok', 'music'],
  ['https://discord.gg/invite', 'Discord', 'chat'],
  ['https://misskey.io/@user', 'Misskey', 'chat'],
  ['https://mstdn.jp/@user', 'Mastodon', 'chat'],
  ['http://www.example.com/me', 'example.com', 'globe'],
  ['https://github.com.example.com/github.com', 'github.com.example.com', 'globe'],
])('detects service from the hostname: %s', (url, label, icon) => {
  expect(profileLinkService(url)).toEqual({ label, icon })
})

it('accepts eight HTTP(S) links and 32-character optional labels, but not nine or malformed links', () => {
  const links = Array.from({ length: 8 }, (_, index) => ({ url: `http://example.com/${index}`, label: 'x'.repeat(32) }))
  expect(validProfileLinks(links)).toBe(true)
  expect(validProfileLinks([...links, links[0]])).toBe(false)
  expect(validProfileLinks([{ url: 'https://example.com', label: 'x'.repeat(33) }])).toBe(false)
  expect(validProfileLinks([{ url: 'https://example.com' }])).toBe(true)
  expect(validProfileLinks([{ url: 'ftp://example.com' }])).toBe(false)
  expect(validProfileLinks([{ url: 'https://user:pass@example.com' }])).toBe(false)
  expect(validProfileLinks([])).toBe(false)
  expect(validProfileLinks([], true)).toBe(true)
})

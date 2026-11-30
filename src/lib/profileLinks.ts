import { isHttpUrl } from './wires'

// Match complete domains (including subdomains), not arbitrary URL substrings.
export function profileLinkService(url: string) {
  const host = isHttpUrl(url) ? new URL(url).hostname.toLowerCase().replace(/\.$/, '') : ''
  const matches = (...domains: string[]) => domains.some(domain => host === domain || host.endsWith(`.${domain}`))
  if (matches('x.com', 'twitter.com')) return { icon: 'socialX', label: 'X / Twitter' } as const
  if (matches('bsky.app', 'bsky.social')) return { icon: 'butterfly', label: 'Bluesky' } as const
  if (matches('github.com')) return { icon: 'repo', label: 'GitHub' } as const
  if (matches('youtube.com', 'youtu.be')) return { icon: 'video', label: 'YouTube' } as const
  if (matches('itch.io')) return { icon: 'gamepad', label: 'itch.io' } as const
  if (matches('steampowered.com', 'steamcommunity.com')) return { icon: 'gamepad', label: 'Steam' } as const
  if (matches('booth.pm')) return { icon: 'store', label: 'BOOTH' } as const
  if (matches('pixiv.net')) return { icon: 'image', label: 'pixiv' } as const
  if (matches('instagram.com')) return { icon: 'camera', label: 'Instagram' } as const
  if (matches('tiktok.com')) return { icon: 'music', label: 'TikTok' } as const
  if (matches('discord.gg', 'discord.com', 'discordapp.com')) return { icon: 'chat', label: 'Discord' } as const
  if (/(^|[.-])misskey([.-]|$)/.test(host)) return { icon: 'chat', label: 'Misskey' } as const
  if (/(^|[.-])(mastodon|mstdn)([.-]|$)/.test(host)) return { icon: 'chat', label: 'Mastodon' } as const
  if (matches('fedibird.com', 'nijimiss.moe', 'io.misskey.jp')) return { icon: 'chat', label: 'Fediverse' } as const
  return { icon: 'globe', label: host.replace(/^www\./, '') } as const
}

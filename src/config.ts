import { isEd25519DidKey } from './crypto/didIdentity'

export const APP_ID = 'gdm-world'
// First-time, watch-only and presenter steps on the official site of the VRChat meetup.
export const MEETUP_JOIN_URL = 'https://gdm.tik-choco.com/#join'
// The developers page (#/developers) stays hidden until escrow save/restore is confirmed against a real mistl daemon.
// Set VITE_DEVELOPERS_PAGE=on to show it. See docs/developers-page.md.
export const developersPageEnabled = () => import.meta.env.VITE_DEVELOPERS_PAGE === 'on'
export const GLOBAL_ROOM_ID = 'gdm-world-global'
export const CATALOG_SCOPE_ID = 'gdm-world-catalog-0173ebadfb432886a12466acc316b3139b825c29'

// Add deployment-wide roots here or set VITE_ROOT_ADMIN_DIDS to a comma-separated list.
const builtInRoots: string[] = ['did:key:z6MktDjvC7wnqUP88bS8g7kAy9PHGfMzNgmfsv7V4zKWHy4G']
const envRoots = (import.meta.env.VITE_ROOT_ADMIN_DIDS as string | undefined)?.split(',') ?? []
export const ROOT_ADMIN_DIDS: string[] = [...new Set(
  [...builtInRoots, ...envRoots].map(did => did.trim()).filter(isEd25519DidKey),
)]

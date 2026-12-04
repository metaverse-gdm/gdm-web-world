import { expect, it } from 'vitest'
import { mistSignalingConfig } from './mistSignaling'

it('prefers loopback relays while preserving the shared discovery settings', () => {
  expect(mistSignalingConfig()).toStrictEqual({
    signaling: {
      mode: 'nostr_auto',
      nostr: {
        relays: [],
        discoveryKind: 25049,
        messageKind: 25050,
        ttlSeconds: 600,
        inviteSalt: 'tik-choco-v1',
        inviteCode: 'tik-choco-public-v1',
      },
    },
  })
})

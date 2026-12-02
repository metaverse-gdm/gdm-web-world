import { expect, it, vi } from 'vitest'
import { composePackConversation, CONVERSE_COOLDOWN_MS, conversationAvailable, parseConverseReply, standInConversation } from './standinConverse'
import type { ConverseSpeaker } from './standinConverse'
import type { ChatMessage } from '@tik-choco/mistai'

const speakers: ConverseSpeaker[] = [
  { did: 'did:key:a', signature: 's1', context: '{"displayName":"Mika did:key:a"}', pack: ['Hello', 'Lovely garden'] },
  { did: 'did:key:b', signature: 's2', context: '{"displayName":"Aya"}', pack: ['Hi', 'Nice day'] },
]
it('composes alternating pack lines, prefers unused lines and handles missing packs', () => {
  expect(composePackConversation(speakers[0].pack, speakers[1].pack, 'Greeting', [], () => 0).lines).toEqual([
    { speaker: 0, text: 'Hello' }, { speaker: 1, text: 'Hi' },
  ])
  expect(composePackConversation(speakers[0].pack, [], 'Greeting', ['Hello'], () => 0).lines).toEqual([
    { speaker: 0, text: 'Lovely garden' }, { speaker: 1, text: 'Greeting' },
  ])
  expect(parseConverseReply('{"lines":[{"speaker":0,"text":"Hello"},{"speaker":0,"text":"Hi"}],"topic":"Greeting"}')).toBeUndefined()
})

it('reserves AI budget before requests, reuses cached exchanges, remembers topics and excludes changed consent', async () => {
  const chat = vi.fn<(messages: ChatMessage[]) => Promise<string>>(async () => JSON.stringify({
    lines: [{ speaker: 0, text: 'Hello!' }, { speaker: 1, text: 'Nice garden!' }], topic: 'Flowers',
  }))
  const now = 1000
  const [first, second] = await Promise.all([
    standInConversation('viewer-ai', speakers, 'en', 'Greeting', chat, now),
    standInConversation('viewer-ai', speakers, 'en', 'Greeting', chat, now),
  ])
  expect(first).toEqual(second)
  expect(chat).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(chat.mock.calls)).not.toContain('did:key:')
  expect(await standInConversation('viewer-ai', speakers, 'en', 'Greeting', chat, now + 1)).toEqual(first)
  expect(JSON.parse(sessionStorage.getItem('gdm-world:standin-converse-session:v1')!)['viewer-ai'].conversation).toEqual(first)
  const changed = [{ ...speakers[0], signature: 'new' }, speakers[1]]
  expect(conversationAvailable(first!, changed)).toBe(false)
  expect(await standInConversation('viewer-ai', changed, 'en', 'Greeting', chat, now + 2)).toBeUndefined()
  expect(chat).toHaveBeenCalledTimes(1)
  await standInConversation('viewer-ai', speakers, 'en', 'Greeting', chat, now + CONVERSE_COOLDOWN_MS)
  expect(chat).toHaveBeenCalledTimes(2)
  expect(chat.mock.lastCall![0][1].content).toContain('Flowers')
  await standInConversation('viewer-ai', changed, 'en', 'Greeting', chat, now + CONVERSE_COOLDOWN_MS * 2)
  expect(chat.mock.lastCall![0][1].content).not.toContain('Flowers')
})

it('uses reviewed lines when AI fails, then rotates repeated pack topics after the cooldown', async () => {
  const chat = vi.fn(async () => { throw new Error('offline') })
  const start = 2000
  const first = await standInConversation('viewer-pack', speakers, 'en', 'Greeting', chat, start, () => 0)
  expect(first?.lines.map(line => line.text)).toEqual(['Hello', 'Hi'])
  const second = await standInConversation('viewer-pack', speakers, 'en', 'Greeting', undefined, start + CONVERSE_COOLDOWN_MS, () => 0)
  expect(second?.lines.map(line => line.text)).toEqual(['Lovely garden', 'Nice day'])
  expect(await standInConversation('viewer-pack', speakers.slice(0, 1), 'en', 'Greeting', chat, start)).toBeUndefined()
  expect(chat).toHaveBeenCalledOnce()
})

it('bounds remembered topics for a pair and the number of stored pairs', async () => {
  for (let i = 0; i < 7; i++) {
    await standInConversation('viewer-memory', speakers, 'en', 'Greeting', undefined, 5000 + i * CONVERSE_COOLDOWN_MS, () => 0)
  }
  const load = () => JSON.parse(localStorage.getItem('gdm-world:standin-converse-memory:v1')!) as Record<string, { topics: string[] }>
  const entry = Object.entries(load()).find(([key]) => key.includes('viewer-memory'))!
  expect(entry[1].topics).toHaveLength(4)
  for (let i = 0; i < 30; i++) {
    await standInConversation('viewer-' + i, speakers, 'en', 'Greeting', undefined, 10_000_000 + i, () => 0)
  }
  expect(Object.keys(load())).toHaveLength(24)
})

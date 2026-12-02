import { expect, it, vi } from 'vitest'
import { aiGardenNarration, narrationInput } from './gardenNarrationAi'
import { requestChatCompletion } from './ai/llm'
import { narrate } from './gardenNarration'
import { messages } from '../i18n'
import type { GardenEvent } from './gardenFeed'

vi.mock('./ai/llm', () => ({ requestChatCompletion: vi.fn() }))

it('projects a bounded feed without identifiers, sanitizes and deduplicates AI narration', async () => {
  const events: GardenEvent[] = Array.from({ length: 100 }, (_, at) => ({
    type: 'standin.note', at, actor: 'did:key:private', noteSignature: 'signature', text: 'Hello did:key:private', mine: true,
  }))
  const input = narrationInput(events, () => 'Mika did:key:private', () => undefined, 'en', false)
  expect(input).not.toContain('did:key:')
  expect(input).not.toContain('signature')
  expect(JSON.parse(input).events).toHaveLength(24)
  const chat = vi.mocked(requestChatCompletion)
  chat.mockResolvedValue('**Welcome back!**\nSomeone left a note. did:key:private')
  const key = 'visit:1:' + input
  const [a, b] = await Promise.all([aiGardenNarration(key, input), aiGardenNarration(key, input)])
  expect(a).toBe('Welcome back! Someone left a note. [redacted]')
  expect(b).toBe(a)
  expect(await aiGardenNarration(key, input)).toBe(a)
  expect(chat).toHaveBeenCalledTimes(1)
  expect(chat.mock.calls[0][0][1].content).toBe(input)
  expect(Object.values(JSON.parse(sessionStorage.getItem('gdm-world:garden-narration:v1')!))).toContain(a)
  await aiGardenNarration('visit:2:' + input, input)
  expect(chat).toHaveBeenCalledTimes(2)
})

it('keeps the immediate template on AI errors or invalid output and caches failures', async () => {
  const chat = vi.mocked(requestChatCompletion)
  chat.mockClear()
  chat.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(' ** ')
  const fallback = narrate([], messages.en)
  expect(await aiGardenNarration('offline', '{}') ?? fallback).toBe(fallback)
  expect(await aiGardenNarration('offline', '{}') ?? fallback).toBe(fallback)
  expect(await aiGardenNarration('invalid', '{}') ?? fallback).toBe(fallback)
  expect(chat).toHaveBeenCalledTimes(2)
})

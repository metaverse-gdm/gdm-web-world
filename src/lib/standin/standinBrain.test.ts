import type { ChatMessage } from '@tik-choco/mistai'
import { expect, it, vi } from 'vitest'
import { LIMITS } from '../wires'
import { STANDIN_LIMITS } from './standin'
import { StandInBrain } from './standinBrain'
import { packPrompt, parsePackReply, pickLine, sanitizeStandInReply } from './standinPack'

it('parses fenced arrays, strips wrappers, deduplicates and bounds generated lines', () => {
  const lines = parsePackReply('Here are the lines:\n```json\n' + JSON.stringify(['Mika: "Hello!"', 'Hello!', 12, null, 'A [bracket] and "quote"', '🌸'.repeat(200), 'a'.repeat(200)]) + '\n```')
  expect(lines).toEqual(['Hello!', 'A [bracket] and "quote"', 'a'.repeat(LIMITS.standinPackLine)])
  expect(parsePackReply(JSON.stringify(Array.from({ length: 20 }, (_, i) => 'line ' + i)))).toHaveLength(LIMITS.standinPackLines)
  expect(parsePackReply('not json')).toEqual([])
  expect(parsePackReply('["broken"')).toEqual([])
  expect(packPrompt('Mika', 'Friendly', 'ja')[0].content).toContain('Japanese')
  expect(sanitizeStandInReply('Mika: 「Hello!」', 160)).toBe('Hello!')
})

it('selects fresh pack lines and falls back to a greeting with no AI or pack', async () => {
  expect(pickLine(['A', 'B'], [0], 0)).toBe(1)
  expect(pickLine([], [], 0)).toBe(-1)
  const brain = new StandInBrain(() => 0)
  expect(await brain.reply('context', 'hi', ['A', 'B', 'C'], 'Greeting')).toEqual({ text: 'A', fallback: true })
  expect(await brain.reply('context', 'hi', ['A', 'B', 'C'], 'Greeting')).toEqual({ text: 'B', fallback: true })
  expect(await brain.reply('context', 'hi', ['A', 'B', 'C'], 'Greeting')).toEqual({ text: 'C', fallback: true })
  expect(await brain.reply('context', 'hi', [], 'Greeting')).toEqual({ text: 'Greeting', fallback: true })
  expect(await brain.reply('context', 'hi', ['A'], 'Greeting', async () => { throw new Error('offline') })).toEqual({ text: 'A', fallback: true })
  expect(await brain.reply('context', 'hi', [], 'Greeting', async () => '   ')).toEqual({ text: 'Greeting', fallback: true })
})

it('bounds model history, input and reply; does not accept simultaneous turns', async () => {
  const brain = new StandInBrain(() => 0)
  const chat = vi.fn<(messages: ChatMessage[]) => Promise<string>>(async () => 'a'.repeat(1000))
  for (let i = 0; i < 10; i++) {
    expect(await brain.reply('context', 'x'.repeat(1000), [], 'Greeting', chat)).toEqual({
      text: 'a'.repeat(STANDIN_LIMITS.replyChars), fallback: false,
    })
  }
  const sent = chat.mock.lastCall![0]
  expect(sent).toHaveLength(2 + STANDIN_LIMITS.maxHistoryTurns * 2)
  expect(sent[0]).toEqual({ role: 'system', content: 'context' })
  expect(sent.at(-1)?.content).toHaveLength(STANDIN_LIMITS.heardChars)
  const pending = brain.reply('context', 'wait', [], 'Greeting', chat)
  expect(await brain.reply('context', 'another', [], 'Greeting', chat)).toBeUndefined()
  await pending
  expect(await brain.reply('context', '   ', [], 'Greeting', chat)).toBeUndefined()
})

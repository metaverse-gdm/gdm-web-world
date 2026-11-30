import { expect, it, vi } from 'vitest'
import { generateHighlights } from './highlights'
import type { ChatMessage } from '@tik-choco/mistai'

const source = { title: '魔法ゲーム', summary: '異世界探検', description: '魔法を作る。' }

it('requests the source language and parses fenced JSON, trimming, deduping and limiting graphemes and count', async () => {
  const request = vi.fn<(messages: ChatMessage[]) => Promise<string>>(async () => '```json\n' + JSON.stringify([' 魔法を作る ', '魔法を作る', '👩🏽‍🚀'.repeat(32), '森'.repeat(33), '', '三', '四', '五', '六', '七']) + '\n```')
  expect(await generateHighlights(source, request)).toEqual(['魔法を作る', '👩🏽‍🚀'.repeat(32), '三', '四', '五', '六'])
  expect(request.mock.calls[0][0][0].content).toContain('language of the description')
  expect(request.mock.calls[0][0][1].content).toBe(JSON.stringify(source))
})

it.each(['no JSON', '[42]', '{}', '["\\n"]', '["two\\nlines"]'])('rejects malformed output (%s)', async output => {
  await expect(generateHighlights(source, async () => output)).rejects.toThrow()
})

it('propagates the model error for the form', async () => {
  await expect(generateHighlights(source, async () => { throw new Error('Provider failed') })).rejects.toThrow('Provider failed')
})

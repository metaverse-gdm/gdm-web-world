import { expect, it } from 'vitest'
import { messages, languages } from '../i18n'
import type { GardenEvent } from './gardenFeed'
import { narrate } from './gardenNarration'

const published: GardenEvent = { type: 'project.published', actor: 'alice', at: 1, projectId: 'project' }
const updated: GardenEvent = { ...published, type: 'project.updated', at: 2 }
const reaction: GardenEvent = { ...published, type: 'reaction.added', emoji: '👍', mine: true }
const review: GardenEvent = { ...published, type: 'review.added', reviewId: 'review', mine: true }

it('prioritizes a welcome, reviews and reactions on own works, then publication counts', () => {
  expect(narrate([review, published], messages.ja, { firstVisit: true })).toBe('ようこそ！庭園をのぞいてみよう')
  expect(narrate([published, reaction, review], messages.ja)).toBe('あなたの作品に感想が届いてるよ')
  expect(narrate([published, reaction], messages.ja)).toBe('あなたの作品にリアクションが届いてるよ')
  expect(narrate([published, published, published, updated], messages.ja)).toBe('おかえり！新しい世界が3つできたよ')
  expect(narrate([], messages.ja)).toBe('おかえり！庭園は今日も穏やかだよ')
  expect(narrate([updated], messages.ja)).toBe(messages.ja.garden.narration.active)
  expect(narrate([{ ...review, mine: undefined }, published], messages.ja)).toBe(messages.ja.garden.narration.projects(1))
})

it.each(languages)('has complete garden text in %s', language => {
  const t = messages[language]
  expect(narrate([], t, { firstVisit: true })).toBeTruthy()
  expect(narrate([], t)).toBeTruthy()
  expect(narrate([published], t)).toContain('1')
  expect(narrate([published, published], t)).toContain('2')
  expect(narrate([review], t)).toBeTruthy()
  expect(narrate([reaction], t)).toBeTruthy()
  expect(t.garden.feed['project.published']('Alice')).toContain('Alice')
  for (const type of ['project.updated', 'review.added', 'reaction.added'] as const) {
    expect(t.garden.feed[type]('Alice', 'Title', '👍')).toContain('Title')
  }
  expect(t.garden.feed['member.joined']('Alice')).toContain('Alice')
  expect(Object.values(t.garden.activity)).toHaveLength(4)
})

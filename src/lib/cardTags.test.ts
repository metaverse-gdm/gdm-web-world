import { expect, it } from 'vitest'
import { splitCardTags } from './cardTags'

it('keeps all tags when they fit and reserves room for the overflow chip otherwise', () => {
  expect(splitCardTags([])).toEqual({ visible: [], hidden: [] })
  expect(splitCardTags(['RPG', '3D'])).toEqual({ visible: ['RPG', '3D'], hidden: [] })
  expect(splitCardTags(['RPG', '3D', 'puzzle', 'adventure'])).toEqual({ visible: ['RPG', '3D'], hidden: ['puzzle', 'adventure'] })
})

it('budgets wide text and keeps the leading tag even if it needs CSS ellipsis', () => {
  expect(splitCardTags(['ゲーム制作', 'アクション', '音楽'])).toEqual({ visible: ['ゲーム制作'], hidden: ['アクション', '音楽'] })
  expect(splitCardTags(['a'.repeat(24), 'RPG'])).toEqual({ visible: ['a'.repeat(24)], hidden: ['RPG'] })
})

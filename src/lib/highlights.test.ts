import { describe, expect, it } from 'vitest'
import { cardHighlights, projectHighlights } from './highlights'
import type { ProjectFields } from './wires'

const fields = (overrides: Partial<ProjectFields> = {}): ProjectFields => ({
  title: 'LINKAI ONLINE', summary: '', description: '', tags: [], ...overrides,
})

describe('projectHighlights', () => {
  it('extracts short English sentences, clauses and feature names from Markdown', () => {
    const description = `The second game from TikChoco!
LINKAI ONLINE is a multiplayer sandbox RPG where you can enjoy a free-spirited life in an Eastern fantasy world.
Travel to other realms, study magic, open your own shop, or simply enjoy a peaceful life with friends—the choice is yours.
## Game Features
- **Build Freely** — Create your own home, shop, village, or city.
- **Create Magic** — Combine elements and spell forms to invent original magic.
Some days are for adventure; others are for doing nothing with friends.
Find a place to call home in another world.`
    expect(projectHighlights(fields({ description }), 'en')).toEqual([
      'The second game from TikChoco', 'Travel to other realms', 'Build Freely',
      'Create Magic', 'Some days are for adventure',
    ])
  })

  it('uses the localized Japanese text and splits sentences without spaces', () => {
    const summary = 'ただそこに、異世界がある。森に家を建てる。魔法を作る。ときどき、霧の先まで旅に出る。'
    const project = fields({ summary: 'Explore another world.', translations: { ja: { title: '異世界ゲーム', summary, description: '' } } })
    expect(projectHighlights(project, 'ja')).toEqual(['ただそこに、異世界がある', '森に家を建てる', '魔法を作る', 'ときどき、霧の先まで旅に出る'])
    expect(projectHighlights(project, 'en')).toEqual(['Explore another world'])
  })

  it('strips formatting, links, images and code while keeping short list items whole', () => {
    const description = `## Game Features
- **Build Freely** — Make a home.
1. [Explore the forest](https://example.com/forest).
+ [Trade with friends](./trade)
[Visit the mountains][mountains]
[mountains]: https://example.com/mountains
![A beautiful screenshot](https://example.com/forest.png)
![Another screenshot][cover]
[cover]: https://example.com/cover.png
**Make new friends** and \`secretCode()\` meet villagers.
\`\`another code fragment\`\`
    this indented code should not appear
https://example.com/hidden-url
\`\`\`ts
this code should not appear
\`\`\`
~~~
neither should this code
~~~
More features
-------------
*Discover secret places*.`
    expect(projectHighlights(fields({ description }), 'en')).toEqual([
      'Build Freely — Make a home', 'Explore the forest', 'Trade with friends',
      'Visit the mountains', 'Make new friends and meet villagers', 'Discover secret places',
    ])
  })

  it('preserves decimals and common abbreviations, and dedupes against the title and summary', () => {
    expect(projectHighlights(fields({ summary: 'LINKAI ONLINE. Play with Dr. Fox. Version 2.5 is here!',
      description: 'play with Dr. Fox!\nLINKAI ONLINE\nMake a home. Meet the villagers.' }), 'en')).toEqual([
      'Play with Dr. Fox', 'Version 2.5 is here', 'Make a home', 'Meet the villagers',
    ])
  })

  it('enforces grapheme bounds, including composed emoji and CJK, and caps the result at eight', () => {
    const emoji = '👩🏽‍🚀'
    const exact = `Explore ${emoji.repeat(32)}`
    const japanese = '森'.repeat(32)
    const filler = Array.from({ length: 10 }, (_, i) => `Discover area ${i}`)
    expect(projectHighlights(fields({ summary: ['Short', exact, exact + emoji, japanese, japanese + '森', ...filler].join('\n') }), 'en')).toEqual([
      exact, japanese, ...filler.slice(0, 6),
    ])
    expect(projectHighlights(fields(), 'en')).toEqual([])
  })
  it('uses four graphemes for CJK and six for other scripts', () => {
    expect(projectHighlights(fields({ summary: '森の家。森の冒険。Hello. Forest.' }), 'ja')).toEqual(['森の冒険', 'Forest'])
  })
  it('prefers author highlights without translating them', () => {
    const project = fields({ summary: 'Automatic description', highlights: ['魔法を作る'] })
    expect(cardHighlights(project, 'en')).toEqual(['魔法を作る'])
  })
})

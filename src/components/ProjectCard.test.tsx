import { render } from 'preact'
import { act } from 'preact/test-utils'
import { expect, it } from 'vitest'
import { LanguageContext } from '../i18n'
import type { ProjectFields } from '../lib/wires'
import { ProjectCardView } from './ProjectCard'

it('renders clamped card content, a counted tag overflow and the three actions', () => {
  const host = document.body.appendChild(document.createElement('div'))
  const fields: ProjectFields = {
    title: 'Long title '.repeat(10), summary: 'A long summary '.repeat(10), description: '',
    tags: ['RPG', '3D', 'adventure', 'puzzle'], gameUrl: 'https://game.example.com',
    url: 'https://example.com', repoUrl: 'https://github.com/example/game',
    recruitment: { roles: [], description: '' },
  }
  try {
    act(() => render(<LanguageContext.Provider value="en"><ProjectCardView fields={fields} projectId="project" updatedAt={25} authorDid="author" authorName="Circle" /></LanguageContext.Provider>, host))
    expect(host.querySelector('.work-title')?.getAttribute('title')).toBe(fields.title)
    expect(host.querySelector('.card-title')?.getAttribute('title')).toBe(fields.title)
    expect(host.querySelector('.work-description')?.textContent).toBe(fields.summary)
    expect(host.querySelector('.work-meta .recruitment-badge')).not.toBeNull()
    expect(host.querySelector('.work-tags--compact .work-tags-more')?.textContent).toBe('+2')
    expect(host.querySelector('.work-tags-more')?.getAttribute('title')).toBe('adventure, puzzle')
    expect([...host.querySelectorAll('.work-action-links a')].map(link => link.getAttribute('href'))).toEqual([fields.gameUrl, fields.url, fields.repoUrl])
    expect(host.querySelector('.work-action-links .project-play-link.primary > svg')).not.toBeNull()
    expect(host.querySelectorAll('.work-action-links .project-play-link > svg')).toHaveLength(1)
    expect(host.querySelectorAll('.work-action-links a:not(.project-play-link) > svg')).toHaveLength(0)
    expect(host.querySelector('.work-visual .work-play')?.getAttribute('href')).toBe(fields.gameUrl)
  } finally {
    act(() => render(null, host))
    host.remove()
  }
})

import { render } from 'preact'
import { act } from 'preact/test-utils'
import { expect, it } from 'vitest'
import { LanguageContext } from '../i18n'
import { Avatar } from './Avatar'
import { PresenceStatusBadge } from './MemberStatus'

it('renders a localized accessible dot only for online presence, with manual status taking label priority', () => {
  const host = document.body.appendChild(document.createElement('div'))
  try {
    act(() => render(<Avatar />, host))
    expect(host.querySelector('.presence-dot')).toBeNull()
    act(() => render(<LanguageContext.Provider value="ja"><Avatar presence="playing" />
      <PresenceStatusBadge status={{ text: '休憩中', setAt: 1 }} presence={{ activity: 'playing', since: 1 }} />
    </LanguageContext.Provider>, host))
    expect(host.querySelector('.presence-dot')?.getAttribute('aria-label')).toBe('プレイ中')
    expect(host.querySelector('.presence-dot')?.getAttribute('title')).toBe('プレイ中')
    expect(host.querySelector('.presence-avatar > .avatar')).not.toBeNull()
    expect(host.querySelector('.member-status')?.textContent).toBe('休憩中')
    act(() => render(<LanguageContext.Provider value="en"><Avatar presence="developing" />
      <PresenceStatusBadge presence={{ activity: 'developing', since: 1 }} />
    </LanguageContext.Provider>, host))
    expect(host.querySelector('.presence-dot')?.getAttribute('aria-label')).toBe('Developing')
    expect(host.querySelector('.member-status')?.textContent).toBe('Developing')
    expect(host.querySelector('.member-status[data-status="developing"] svg')).not.toBeNull()
  } finally { act(() => render(null, host)); host.remove() }
})

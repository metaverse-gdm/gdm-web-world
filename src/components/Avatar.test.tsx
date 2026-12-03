import { render } from 'preact'
import { act } from 'preact/test-utils'
import { expect, it, vi } from 'vitest'
import { Avatar } from './Avatar'

vi.mock('../lib/identity', () => ({
  useProfileImageUrl: () => 'data:image/png;base64,',
}))

it.each(['あおい', 'Alex', '小林'])('names a standalone avatar for %s and hides a decorative one', name => {
  const host = document.createElement('div')
  try {
    act(() => render(<><Avatar name={name} /><Avatar /><bdi>{name}</bdi></>, host))
    // A visible img with nonempty alt has the implicit image role and takes its name from alt.
    const image = host.querySelector('img[alt]:not([alt=""]):not([aria-hidden="true"] *)')
    expect(image?.getAttribute('alt')).toBe(name)
    expect(host.querySelector('[aria-hidden="true"] img[alt=""]')).not.toBeNull()
  } finally {
    act(() => render(null, host))
  }
})

import { render } from 'preact'
import { act } from 'preact/test-utils'
import { expect, it, vi } from 'vitest'
import { LanguageContext } from '../i18n'
import { BgmPreview } from './BgmPreview'

vi.mock('../lib/bgm', () => ({
  BGM_VOLUME: 0.35,
  createAudioTrack: () => ({
    play: async () => {},
    fadeTo: vi.fn(),
    dispose: vi.fn(),
  }),
}))

it.each([
  ['ja', 'BGMを試聴'],
  ['en', 'Preview BGM'],
  ['zh', '试听BGM'],
] as const)('names the preview toggle and announces its pressed state in %s', async (language, name) => {
  const host = document.createElement('div')
  const button = () => host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)
  const show = (url: string) => act(() => render(<LanguageContext.Provider value={language}>
    <BgmPreview url={url} />
  </LanguageContext.Provider>, host))
  try {
    show('https://example.test/preview.mp3')
    expect(button()?.getAttribute('aria-pressed')).toBe('false')
    await act(async () => button()?.click())
    expect(button()?.getAttribute('aria-pressed')).toBe('true')
    act(() => button()?.click())
    expect(button()?.getAttribute('aria-pressed')).toBe('false')
    await act(async () => button()?.click())
    show('https://example.test/next.mp3')
    expect(button()?.getAttribute('aria-pressed')).toBe('false')
  } finally {
    act(() => render(null, host))
  }
})

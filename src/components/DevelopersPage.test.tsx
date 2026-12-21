import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { LanguageContext } from '../i18n'
import type { Language } from '../i18n'
import { DevelopersPage } from './DevelopersPage'

let host: HTMLDivElement
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'))
})
afterEach(() => {
  act(() => render(null, host))
  host.remove()
})

function draw(language: Language) {
  act(() => render(<LanguageContext.Provider value={language}><DevelopersPage /></LanguageContext.Provider>, host))
}

it('explains how to use mistseed and host a catalog backup in Japanese', () => {
  draw('ja')

  expect([...host.querySelectorAll('h1, h2, h3')].map(heading => heading.textContent)).toEqual([
    '開発者の方へ',
    'mistseed でできること',
    '小さな例（ルームに入ってメッセージを受け取る）',
    '控えを預かる',
    '預かる内容',
    '控えは上書き・削除され得ます',
  ])
  const status = host.querySelector('[role="note"]')?.textContent
  expect(status).toContain('0.3.1')
  expect(status).toContain('1.0 未満のため API はまだ安定しておらず')
  const blocks = [...host.querySelectorAll('pre > code')].map(block => block.textContent)
  expect(blocks).toEqual([
    'npm install --save-exact @tik-choco/mistseed@0.3.1 @tik-choco/mistlib-web@0.3.1-beta.7',
    expect.stringContaining('const lease = acquireRoom("demo");'),
    'mistl escrow rooms add <room>\nmistl daemon stop\nmistl daemon start\nmistl network on',
  ])
  expect(host.querySelectorAll('ol > li')).toHaveLength(5)
  expect(host.querySelector('ol a[href="#/settings"]')?.textContent).toBe('設定')
  expect(host.textContent).toContain('プロフィール、公開中の作品・プロフィール・グループの画像が入ります')
  expect(host.textContent).toContain('削除済みの投稿も、元の記録と削除の記録の両方が履歴として残ります')
  expect(host.querySelector('.developers-warning')?.textContent).toContain('スロットを削除することもでき')

  for (const href of [
    'https://www.npmjs.com/package/@tik-choco/mistseed',
    'https://github.com/tik-choco/mistseed',
    'https://github.com/metaverse-gdm/gdm-web-world/blob/main/docs/mistl-compatibility.md',
  ]) {
    const link = host.querySelector<HTMLAnchorElement>(`a[href="${href}"]`)
    expect(link?.target).toBe('_blank')
    expect(link?.rel).toBe('noopener noreferrer')
    expect(link?.querySelector('.sr-only')?.textContent).toBe('（新しいタブで開く）')
  }
})

it.each([
  { language: 'en', title: 'For developers', status: 'The API is unstable before 1.0', escrow: 'Host a catalog backup', exit: 'When leaving the room' },
  { language: 'zh', title: '面向开发者', status: '1.0 之前的 API 尚未稳定', escrow: '托管目录备份', exit: '退出房间时' },
] as const)('renders the $language messages', ({ language, title, status, escrow, exit }) => {
  draw(language)

  expect(host.querySelector('h1')?.textContent).toBe(title)
  expect(host.querySelector('[role="note"]')?.textContent).toContain(status)
  expect([...host.querySelectorAll('h2')].map(heading => heading.textContent)).toContain(escrow)
  expect(host.querySelector('pre[aria-labelledby] > code')?.textContent).toContain(`// ${exit}: off(); lease.release();`)
})

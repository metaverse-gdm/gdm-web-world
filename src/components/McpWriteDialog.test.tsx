import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { LanguageContext } from '../i18n'
import type { ProjectApproval } from '../lib/mcp/write'
import { APPROVAL_TIMEOUT_MS, createProjectWriter } from '../lib/mcp/write'
import { deriveCatalog } from '../lib/catalogStore'
import { createDidIdentity } from '../crypto/didIdentity'
import { McpWriteDialog } from './McpWriteDialog'

let host: HTMLDivElement
const approval: ProjectApproval = {
  approvalId: 1, fingerprint: 'a'.repeat(64), authorId: 'author',
  fields: { title: 'New title', summary: 'Summary', description: 'Description', tags: ['game'],
    media: [{ url: 'https://example.com/image.png' }] },
}
beforeEach(() => { host = document.body.appendChild(document.createElement('div')) })
afterEach(() => { act(() => render(null, host)); host.remove(); vi.useRealTimers() })

function setup(value: ProjectApproval) {
  const decide = vi.fn()
  act(() => render(<LanguageContext.Provider value="en">
    <McpWriteDialog approval={value} onClose={decide} />
  </LanguageContext.Provider>, host))
  return { decide, dialog: host.querySelector('dialog')! }
}

it('previews a new post with the gateway fingerprint and no external media loads', async () => {
  const { dialog, decide } = setup(approval)
  expect(dialog.open).toBe(true)
  expect(dialog.textContent).toContain('Approve this MCP post?')
  expect(dialog.textContent).toContain(approval.fingerprint)
  expect(dialog.textContent).toContain('New title')
  expect(dialog.textContent).toContain('https://example.com/image.png')
  expect(dialog.querySelector('img, iframe, video')).toBeNull()
  expect(dialog.querySelector('button[value="cancel"]')?.textContent).toBe('Reject')
  await act(async () => dialog.querySelector<HTMLButtonElement>('button[value="confirm"]')!.click())
  expect(decide).toHaveBeenCalledExactlyOnceWith(true)
})

it('shows only changed fields and reports refusal when closed without approval', async () => {
  const { dialog, decide } = setup({ ...approval, projectId: 'project-id',
    before: { ...approval.fields, title: 'Old title' } })
  expect(dialog.textContent).toContain('Approve this MCP edit?')
  expect(dialog.textContent).toContain('Old title')
  expect(dialog.textContent).toContain('New title')
  expect(dialog.textContent).toContain('Before')
  expect(dialog.textContent).toContain('After')
  expect(dialog.textContent).not.toContain('https://example.com/image.png')
  await act(async () => dialog.querySelector<HTMLButtonElement>('button[value="cancel"]')!.click())
  expect(decide).toHaveBeenCalledExactlyOnceWith(false)
})

it('labels the author question in a confirmation to clear it', () => {
  const { dialog } = setup({ ...approval, projectId: 'project-id', before: { ...approval.fields, reviewQuestion: 'What worked?' } })
  expect(dialog.querySelector('dl dt')?.textContent).toBe('Question from the author')
  expect(Array.from(dialog.querySelectorAll('dl pre'), value => value.textContent)).toEqual(['What worked?', '—'])
})

it('shows a VRChat world change in the confirmation, and nothing when it is unchanged', () => {
  const label = 'Publish to a VRChat world'
  const set = setup({ ...approval, projectId: 'project-id', before: approval.fields, fields: { ...approval.fields, vrchatWorld: true } })
  expect(set.dialog.textContent).toContain(label)
  expect(Array.from(set.dialog.querySelectorAll('dl pre'), value => value.textContent)).toEqual(['—', 'true'])
  act(() => render(null, host))
  const cleared = setup({ ...approval, projectId: 'project-id', before: { ...approval.fields, vrchatWorld: true }, fields: approval.fields })
  expect(cleared.dialog.textContent).toContain(label)
  expect(Array.from(cleared.dialog.querySelectorAll('dl pre'), value => value.textContent)).toEqual(['true', '—'])
  act(() => render(null, host))
  const same = setup({ ...approval, projectId: 'project-id', before: { ...approval.fields, vrchatWorld: true }, fields: { ...approval.fields, vrchatWorld: true } })
  expect(same.dialog.textContent).not.toContain(label)
  act(() => render(null, host))
  expect(setup(approval).dialog.textContent).not.toContain(label)
  act(() => render(null, host))
  expect(setup({ ...approval, fields: { ...approval.fields, vrchatWorld: true } }).dialog.textContent).toContain(label)
})

it('dismisses the visible dialog on timeout and never publishes', async () => {
  const self = await createDidIdentity()
  const catalog = deriveCatalog([], [self.did], 0)
  const saveProject = vi.fn()
  const writer = createProjectWriter({
    selfId: () => self.did, allowed: () => true, getCatalog: () => catalog, saveProject,
    changed() {
      const current = writer.getApproval()
      render(current ? <McpWriteDialog key={current.approvalId} approval={current}
        onClose={accepted => writer.decide(current, accepted)} /> : null, host)
    },
  })
  vi.useFakeTimers()
  try {
    const pending = writer.confirm({ name: 'project.create', arguments: { title: 'Game', summary: 'Summary' },
      requestId: 1, risk: 'write', signal: new AbortController().signal, definition: { inputSchema: { type: 'object' } } }, approval.fingerprint)
    expect(host.querySelector('dialog')?.open).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(APPROVAL_TIMEOUT_MS) })
    expect(await pending).toBe(false)
    expect(host.querySelector('dialog')).toBeNull()
    expect(saveProject).not.toHaveBeenCalled()
  } finally { writer.cancelAll() }
})

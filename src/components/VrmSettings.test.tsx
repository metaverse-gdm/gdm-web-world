import { render } from 'preact'
import { act } from 'preact/test-utils'
import { expect, it, vi } from 'vitest'
import { LanguageContext } from '../i18n'
import type { LocalVrm, PreparedVrm, VrmConsent } from '../lib/identity/vrmSettings'
import type { Runtime } from '../lib/runtime'
import { modernMeta, modernVrm, sealedRef } from '../test/vrm'
import { VrmSettings } from './VrmSettings'

it.each([true, false])('previews terms before storing, and requires the appropriate consent (redistributable %s)', async redistributable => {
  const bytes = modernVrm({ ...modernMeta, avatarPermission: 'everyone', allowRedistribution: redistributable })
  const store = vi.fn(async () => 'model-cid')
  let own: LocalVrm | null = null
  const save = vi.fn(async (draft: PreparedVrm, consent: VrmConsent) => { own = await draft.confirm(consent, vi.fn(), store) })
  const remove = vi.fn(() => { own = null })
  const runtime = {
    vrm: { own: () => own, save, remove },
    getCatalog: () => ({ avatarBlocks: new Set<string>() }),
  } as unknown as Runtime
  const host = document.body.appendChild(document.createElement('div'))
  try {
    act(() => render(<LanguageContext.Provider value="en"><VrmSettings runtime={runtime} /></LanguageContext.Provider>, host))
    const details = host.querySelector<HTMLDetailsElement>('.vrm-settings')!
    act(() => { details.open = true; details.dispatchEvent(new Event('toggle')) })
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!
    const transfer = new DataTransfer()
    transfer.items.add(new File([bytes], 'model.vrm'))
    await act(async () => { input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true })) })
    await vi.waitFor(() => expect(host.querySelector('.vrm-license')).not.toBeNull())
    expect(host.querySelector('.vrm-license')?.textContent).toContain('Garden model')
    expect(host.querySelector('.vrm-license')?.textContent).toContain('Sora')
    expect(host.querySelector('.vrm-warning') !== null).toBe(!redistributable)
    const boxes = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    expect(boxes.map(box => box.checked)).toEqual(redistributable ? [false, false] : [false, false, false])
    const share = host.querySelector<HTMLButtonElement>('.vrm-actions .primary')!
    expect(share.disabled).toBe(true)
    act(() => boxes[redistributable ? 0 : 1].click())
    expect(share.disabled).toBe(!redistributable)
    expect(save).not.toHaveBeenCalled()
    expect(store).not.toHaveBeenCalled()
    if (!redistributable) act(() => boxes[0].click())
    expect(share.disabled).toBe(false)
    await act(async () => { share.click() })
    await vi.waitFor(() => expect(own).not.toBeNull())
    expect(save).toHaveBeenCalledOnce()
    expect(store).toHaveBeenCalledOnce()
    expect(own).toMatchObject({ standin: false })
    const stopButton = () => [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('Stop sharing'))
    await vi.waitFor(() => expect(stopButton()).toBeDefined())
    const stop = stopButton()!
    await act(async () => { stop.click() })
    expect(remove).toHaveBeenCalledOnce()
    expect(own).toBeNull()
  } finally { act(() => render(null, host)); host.remove() }
})

it('opens the settings with a visible notice when the owner model is blocked', () => {
  const own: LocalVrm = { vrmRef: sealedRef('model'), sha256: 'a'.repeat(64), verdict: 'redistributable',
    termsVersion: 1, attestedAt: 1, standin: false }
  const runtime = {
    vrm: { own: () => own },
    getCatalog: () => ({ avatarBlocks: new Set([own.sha256]) }),
  } as unknown as Runtime
  const host = document.body.appendChild(document.createElement('div'))
  try {
    act(() => render(<LanguageContext.Provider value="en"><VrmSettings runtime={runtime} /></LanguageContext.Provider>, host))
    expect(host.querySelector<HTMLDetailsElement>('.vrm-settings')?.open).toBe(true)
    expect(host.textContent).toContain('An admin has hidden this model.')
    expect(host.textContent).toContain('Replace model')
  } finally { act(() => render(null, host)); host.remove() }
})

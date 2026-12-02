import { render } from 'preact'
import { act } from 'preact/test-utils'
import { expect, it, vi } from 'vitest'
import { LanguageContext } from '../i18n'
import { formatAvatarRef, sealAvatar } from '@tik-choco/mistseed/avatar/core'
import { createVrmSource } from '../lib/identity/vrmSource'
import { modelDigest } from '../lib/identity/vrmSettings'
import type { BillboardMember } from '../lib/plaza/members'
import type { Runtime } from '../lib/runtime'
import { modernMeta, modernVrm, sealedRef } from '../test/vrm'
import { VrmCredits } from './VrmCredits'

it.each(['member', 'admin'] as const)('shows attribution and terms to the viewer; only %s permissions apply', async role => {
  const bytes = modernVrm({ ...modernMeta, avatarPermission: 'everyone', allowRedistribution: true,
    copyrightInformation: 'By Sora', otherLicenseUrl: 'https://example.org/license' })
  const sha256 = await modelDigest(bytes)
  const sealed = await sealAvatar(bytes), vrmRef = formatAvatarRef('model', sealed.key)
  const source = createVrmSource(async () => sealed.bytes)
  const member: BillboardMember = { did: 'owner', name: 'Sora', activity: 'idle', vrmRef, sha256,
    online: true, standIn: false, wandering: true }
  const blockAvatar = vi.fn(async () => {})
  const runtime = { getCatalog: () => ({ roles: new Map([['viewer', role]]) }), getSelf: () => ({ id: 'viewer' }), blockAvatar } as unknown as Runtime
  const host = document.body.appendChild(document.createElement('div'))
  vi.stubGlobal('confirm', vi.fn(() => true))
  try {
    await act(async () => render(<LanguageContext.Provider value="en"><VrmCredits runtime={runtime} member={member} source={source} /></LanguageContext.Provider>, host))
    await vi.waitFor(() => expect(host.textContent).toContain('Garden model'))
    expect(host.textContent).toContain('By Sora')
    expect(host.textContent).toContain('Redistribution')
    expect([...host.querySelectorAll('a')].map(a => a.href)).toEqual([modernMeta.licenseUrl, 'https://example.org/license'])
    const block = host.querySelector<HTMLButtonElement>('.vrm-card-credit > button')
    if (role === 'admin') {
      expect(block).not.toBeNull()
      await act(async () => block!.click())
      expect(blockAvatar).toHaveBeenCalledExactlyOnceWith({ sha256 })
    } else {
      expect(block).toBeNull()
      expect(blockAvatar).not.toHaveBeenCalled()
    }
  } finally { vi.unstubAllGlobals(); source.clear(); act(() => render(null, host)); host.remove() }
})

it('lets an admin hide an unavailable model by CID, never by its sealed key', async () => {
  const member: BillboardMember = { did: 'owner', name: 'Sora', activity: 'idle', vrmRef: sealedRef('model'),
    online: false, standIn: true, wandering: true }
  const source = createVrmSource(async () => { throw new Error('Unavailable') })
  const blockAvatar = vi.fn(async () => {})
  const runtime = { getCatalog: () => ({ roles: new Map([['viewer', 'admin']]) }), getSelf: () => ({ id: 'viewer' }), blockAvatar } as unknown as Runtime
  const host = document.body.appendChild(document.createElement('div'))
  vi.stubGlobal('confirm', vi.fn(() => true))
  try {
    await act(async () => render(<LanguageContext.Provider value="en"><VrmCredits runtime={runtime} member={member} source={source} /></LanguageContext.Provider>, host))
    await vi.waitFor(() => expect(host.querySelector('[role="status"]')).not.toBeNull())
    await act(async () => host.querySelector<HTMLButtonElement>('.vrm-card-credit > button')!.click())
    expect(blockAvatar).toHaveBeenCalledExactlyOnceWith({ cid: 'model' })
  } finally { vi.unstubAllGlobals(); source.clear(); act(() => render(null, host)); host.remove() }
})

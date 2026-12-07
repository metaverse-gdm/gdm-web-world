import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  confirmAdultAge, effectiveAdultMode, isAdultWork, listedFor, listedProjects, mediaAccess, readAdultSettings,
  revokeAdultAge, setAdultMode, subscribeAdultSettings,
} from './adultContent'
import type { AdultSettings } from './adultContent'
import type { ContentRating } from './wires'

const key = 'gdm-world:adult-content:v1'
const adult = { contentRating: 'adult' as const }
const plain = {}
const settings = (confirmed: boolean, mode: AdultSettings['mode']): AdultSettings => ({ confirmed, mode })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.removeItem(key)
})

describe('adult work detection', () => {
  it('treats only an explicit adult rating as adult', () => {
    expect(isAdultWork(adult)).toBe(true)
    expect(isAdultWork(plain)).toBe(false)
    expect(isAdultWork({ contentRating: 'future' } as never)).toBe(false)
    expect(isAdultWork({ contentRating: undefined })).toBe(false)
  })
})

describe('viewer settings', () => {
  it('defaults to hiding adult works without any stored declaration', () => {
    expect(readAdultSettings()).toEqual({ confirmed: false, mode: 'hide' })
  })

  it('stores a self-declaration only on this device and can withdraw it', () => {
    const changed = vi.fn()
    const stop = subscribeAdultSettings(changed)
    confirmAdultAge('blur')
    expect(readAdultSettings()).toEqual({ confirmed: true, mode: 'blur' })
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ confirmed: true, mode: 'blur' })
    setAdultMode('show')
    expect(readAdultSettings().mode).toBe('show')
    setAdultMode('hide')
    expect(readAdultSettings()).toEqual({ confirmed: true, mode: 'hide' })
    revokeAdultAge()
    expect(readAdultSettings()).toEqual({ confirmed: false, mode: 'hide' })
    expect(localStorage.getItem(key)).toBeNull()
    expect(changed).toHaveBeenCalledTimes(4)
    stop()
    confirmAdultAge('show')
    expect(changed).toHaveBeenCalledTimes(4)
  })

  it('never shows adult works through a mode change alone, without a declaration', () => {
    setAdultMode('show')
    setAdultMode('blur')
    expect(readAdultSettings()).toEqual({ confirmed: false, mode: 'hide' })
  })

  it.each([
    'not json', '{}', 'null', '{"confirmed":false,"mode":"show"}', '{"confirmed":true,"mode":"all"}', '{"confirmed":"true","mode":"show"}',
  ])('falls back to hiding for unreadable or inconsistent storage (%s)', stored => {
    localStorage.setItem(key, stored)
    expect(readAdultSettings()).toEqual({ confirmed: false, mode: 'hide' })
  })

  it('ignores a stored mode that was never confirmed', () => {
    expect(effectiveAdultMode(settings(false, 'show'))).toBe('hide')
    expect(effectiveAdultMode(settings(true, 'blur'))).toBe('blur')
  })

  it('stays on the safe default when storage is unavailable', () => {
    const fail = () => { throw new Error('denied') }
    vi.stubGlobal('localStorage', { getItem: fail, setItem: fail, removeItem: fail })
    expect(readAdultSettings()).toEqual({ confirmed: false, mode: 'hide' })
    expect(() => confirmAdultAge('show')).not.toThrow()
  })
})

describe('media access and listing per setting', () => {
  it.each([
    [settings(false, 'hide'), 'blocked', false],
    [settings(false, 'show'), 'blocked', false],
    [settings(true, 'hide'), 'blocked', false],
    [settings(true, 'blur'), 'blur', true],
    [settings(true, 'show'), 'open', true],
  ] as const)('handles an adult work for %o as %s (listed: %s)', (setting, access, listed) => {
    expect(mediaAccess(adult, setting)).toBe(access)
    expect(listedFor(adult, setting)).toBe(listed)
  })

  it.each([settings(false, 'hide'), settings(true, 'blur'), settings(true, 'show'), settings(true, 'hide')])(
    'never restricts works without a rating, for %o', setting => {
      expect(mediaAccess(plain, setting)).toBe('open')
      expect(mediaAccess({ contentRating: 'future' } as never, setting)).toBe('open')
      expect(listedFor(plain, setting)).toBe(true)
    })

  it('filters lists only when adult works are hidden', () => {
    const works: { id: number; contentRating?: ContentRating }[] = [{ id: 1 }, { id: 2, ...adult }, { id: 3 }]
    expect(listedProjects(works, settings(false, 'hide')).map(work => work.id)).toEqual([1, 3])
    expect(listedProjects(works, settings(true, 'blur')).map(work => work.id)).toEqual([1, 2, 3])
    expect(listedProjects(works, settings(true, 'show')).map(work => work.id)).toEqual([1, 2, 3])
  })
})

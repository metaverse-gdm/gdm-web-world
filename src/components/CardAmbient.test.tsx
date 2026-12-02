import { createRef, render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CardAmbient } from './CardAmbient'

let host: HTMLDivElement
let near: (value: boolean) => void
let idle: (() => void) | undefined
const card = createRef<HTMLLIElement>()
const glow = () => host.querySelector<HTMLDivElement>('.card-ambient')!
const image = () => host.querySelector<HTMLImageElement>('.thumbnail img')!
const show = (loaded = true, src = 'https://example.com/cover.png') => act(() => render(<li ref={card}>
  <div class="thumbnail"><img src={src} data-loaded={loaded} /></div>
  <CardAmbient card={card} />
</li>, host))
const flush = () => { const callback = idle; idle = undefined; callback?.() }

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'))
  idle = undefined
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback, options: IntersectionObserverInit) {
      expect(options.rootMargin).toBe('320px')
      near = value => callback([{ isIntersecting: value } as IntersectionObserverEntry], {} as IntersectionObserver)
    }
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('requestIdleCallback', vi.fn((callback: () => void) => { idle = callback; return 1 }))
  vi.stubGlobal('cancelIdleCallback', vi.fn(() => { idle = undefined }))
})
afterEach(() => {
  act(() => render(null, host))
  host.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mockCanvas(color: number[], tainted = false) {
  Object.defineProperties(image(), { naturalWidth: { value: 1920 }, naturalHeight: { value: 1080 } })
  const drawImage = vi.fn()
  const getImageData = vi.fn((_x: number, _y: number, width: number, height: number) => {
    if (tainted) throw new DOMException('Tainted canvas', 'SecurityError')
    const data = new Uint8ClampedArray(width * height * 4)
    for (let i = 0; i < data.length; i += 4) data.set(color, i)
    return { data, width, height } as ImageData
  })
  const putImageData = vi.fn<(data: ImageData, x: number, y: number) => void>()
  const createImageData = (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4), width, height })
  const context = { drawImage, getImageData, putImageData, createImageData, filter: 'none' }
  vi.spyOn(HTMLCanvasElement.prototype as { getContext(type: '2d'): CanvasRenderingContext2D | null }, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
  return context
}

it('prepares both theme variants during idle near the viewport, without any hover or repeated sampling', () => {
  show()
  const context = mockCanvas([150, 30, 90, 255])
  const { drawImage, getImageData, putImageData } = context
  expect(idle).toBeUndefined()
  near(true)
  expect(idle).toBeDefined()
  expect(drawImage).not.toHaveBeenCalled()
  flush()
  const canvases = [...glow().querySelectorAll('canvas')]
  expect(glow().dataset.source).toBe('image')
  expect(canvases.map(canvas => [canvas.width, canvas.height])).toEqual([[32, 18], [32, 18]])
  expect(drawImage).toHaveBeenCalledExactlyOnceWith(image(), 0, 0, 32, 18)
  expect(getImageData).toHaveBeenCalledOnce()
  expect(context.filter).toBe('blur(2px)')
  const dark = putImageData.mock.calls[0][0].data
  const light = putImageData.mock.calls[1][0].data
  expect(dark[0] - dark[1]).toBeGreaterThan(120)
  expect(light[0]).toBeGreaterThan(dark[0])
  expect(light[1]).toBeGreaterThan(dark[1])
  expect(.2126 * light[0] + .7152 * light[1] + .0722 * light[2]).toBeGreaterThan(200)
  near(false)
  near(true)
  show()
  expect(idle).toBeUndefined()
  expect([...glow().querySelectorAll('canvas')]).toEqual(canvases)
  expect(drawImage).toHaveBeenCalledOnce()
})

it.each([false, true])('uses a theme accent for monochrome or tainted covers (tainted: %s)', tainted => {
  show()
  const { getImageData } = mockCanvas([25, 25, 25, 255], tainted)
  near(true)
  flush()
  expect(getImageData).toHaveBeenCalledOnce()
  expect(glow().dataset.source).toBe('accent')
  expect(glow().children).toHaveLength(0)
})

it('waits for loading, cancels pending work offscreen, and clears stale layers on cover changes', async () => {
  show(false)
  mockCanvas([150, 30, 90, 255])
  near(true)
  expect(idle).toBeUndefined()
  show(true)
  await vi.waitFor(() => expect(idle).toBeDefined())
  near(false)
  expect(idle).toBeUndefined()
  near(true)
  flush()
  expect(glow().dataset.source).toBe('image')
  show(false, 'https://example.com/new.png')
  await vi.waitFor(() => expect(glow().dataset.source).toBeUndefined())
  expect(glow().children).toHaveLength(0)
  show(true, 'https://example.com/new.png')
  await vi.waitFor(() => expect(idle).toBeDefined())
  act(() => render(null, host))
  expect(idle).toBeUndefined()
})

it('falls back to a timer when idle callbacks and intersection observation are unavailable', async () => {
  vi.stubGlobal('requestIdleCallback', undefined)
  vi.stubGlobal('IntersectionObserver', undefined)
  show()
  mockCanvas([0, 0, 0, 255])
  await vi.waitFor(() => expect(glow().dataset.source).toBe('accent'))
})

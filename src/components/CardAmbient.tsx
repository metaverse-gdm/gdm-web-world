import type { RefObject } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'

export const ambientPointerQuery = '(hover: hover) and (pointer: fine)'

// Both theme variants are tiny, static rasters. Read the thumbnail only once;
// external images without CORS and achromatic covers get a theme-colored halo.
function glowImages(image: HTMLImageElement): HTMLCanvasElement[] {
  try {
    const scale = 32 / Math.max(image.naturalWidth, image.naturalHeight)
    if (!Number.isFinite(scale) || scale <= 0) return []
    const dark = document.createElement('canvas')
    dark.width = Math.max(1, Math.round(image.naturalWidth * scale))
    dark.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const ctx = dark.getContext('2d', { willReadFrequently: true })
    if (!ctx) return []
    ctx.imageSmoothingQuality = 'high'
    // Bake the blur into the tiny raster instead of filtering a card-sized
    // surface during every opacity transition.
    if ('filter' in ctx) ctx.filter = 'blur(2px)'
    ctx.drawImage(image, 0, 0, dark.width, dark.height)
    const pixels = ctx.getImageData(0, 0, dark.width, dark.height)
    const data = pixels.data
    let chroma = 0, luminance = 0, weight = 0
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2], alpha = data[i + 3]
      chroma += (Math.max(r, g, b) - Math.min(r, g, b)) * alpha
      luminance += (.2126 * r + .7152 * g + .0722 * b) * alpha
      weight += alpha
    }
    if (!weight || chroma / weight < 22) return []
    // Lift darker covers a little more to avoid muddy colors on pale surfaces.
    const lift = luminance / weight < 80 ? .6 : .5
    const light = document.createElement('canvas')
    light.width = dark.width
    light.height = dark.height
    const lightCtx = light.getContext('2d')
    if (!lightCtx) return []
    const lightPixels = lightCtx.createImageData(light.width, light.height)
    for (let i = 0; i < data.length; i += 4) {
      const gray = .2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2]
      // Keep darker patches (such as shadows inside a colorful cover) luminous
      // too, rather than allowing them to become gray smudges on light pages.
      const lightLift = gray < 210 ? Math.max(lift, (210 - gray) / (255 - gray)) : lift
      for (let channel = i; channel < i + 3; channel++) {
        const saturated = Math.max(0, Math.min(255, gray + (data[channel] - gray) * 1.4))
        data[channel] = saturated
        lightPixels.data[channel] = saturated * (1 - lightLift) + 255 * lightLift
      }
      lightPixels.data[i + 3] = data[i + 3]
    }
    ctx.putImageData(pixels, 0, 0)
    lightCtx.putImageData(lightPixels, 0, 0)
    dark.className = 'card-ambient-image card-ambient-dark'
    light.className = 'card-ambient-image card-ambient-light'
    return [light, dark]
  } catch { return [] }
}

function whenIdle(callback: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(callback, { timeout: 500 })
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(callback, 0)
  return () => window.clearTimeout(id)
}

export function CardAmbient({ card }: { card: RefObject<HTMLLIElement> }) {
  const glow = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const host = glow.current!
    const element = card.current
    const thumbnail = element?.querySelector('.thumbnail')
    if (!element || !thumbnail) return

    let near = typeof IntersectionObserver !== 'function'
    let sampled: HTMLImageElement | null = null
    let source = ''
    let cancel: (() => void) | undefined

    function update() {
      const image = thumbnail!.querySelector<HTMLImageElement>('img[data-loaded="true"]')
      const src = image?.currentSrc || image?.src || ''
      if (image !== sampled || src !== source) {
        cancel?.()
        cancel = undefined
        sampled = image
        source = src
        host.replaceChildren()
        delete host.dataset.source
      }
      if (!near) { cancel?.(); cancel = undefined; return }
      if (!image || cancel || host.dataset.source) return
      cancel = whenIdle(() => {
        cancel = undefined
        const layers = glowImages(image)
        host.replaceChildren(...layers)
        host.dataset.source = layers.length ? 'image' : 'accent'
      })
    }

    const mutation = new MutationObserver(update)
    mutation.observe(thumbnail, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-loaded', 'src'] })
    const intersection = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
      near = entries.some(entry => entry.isIntersecting)
      update()
    }, { rootMargin: '320px' }) : undefined
    intersection?.observe(element)
    update()
    return () => { mutation.disconnect(); intersection?.disconnect(); cancel?.() }
  }, [card])

  return <div ref={glow} class="card-ambient" aria-hidden="true" />
}

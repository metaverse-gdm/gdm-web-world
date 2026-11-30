import { useLayoutEffect, useRef } from 'preact/hooks'

export function useAutoGrowTextarea() {
  const textarea = useRef<HTMLTextAreaElement>(null)

  // Native field-sizing follows text and available width. The fallback runs
  // after each render, including when a hidden tab becomes visible again.
  useLayoutEffect(() => {
    if (window.CSS?.supports('field-sizing', 'content')) return
    const field = textarea.current
    if (!field || field.closest('[hidden]')) return
    function resize() {
      if (!field) return
      field.style.height = 'auto'
      field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`
    }
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  })

  return textarea
}

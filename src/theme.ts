export type Theme = 'light' | 'dark'

function readSavedTheme(): Theme | null {
  try {
    const saved = window.localStorage.getItem('tc-theme')
    return saved === 'light' || saved === 'dark' ? saved : null
  } catch {
    return null
  }
}

let chosenTheme = readSavedTheme()
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<(theme: Theme) => void>()

export function getTheme(): Theme {
  return chosenTheme ?? (systemTheme.matches ? 'dark' : 'light')
}

/** Returns false when the choice only lasts for this session. */
export function setTheme(theme: Theme): boolean {
  let saved = true
  chosenTheme = theme
  document.documentElement.dataset.theme = theme
  try {
    window.localStorage.setItem('tc-theme', theme)
  } catch {
    saved = false
  }
  listeners.forEach(listener => listener(theme))
  return saved
}

/** Forgets the manual choice and follows the system again. Returns false when that only lasts for this session. */
export function clearTheme(): boolean {
  let saved = true
  chosenTheme = null
  delete document.documentElement.dataset.theme
  try {
    window.localStorage.removeItem('tc-theme')
  } catch {
    saved = false
  }
  const theme = getTheme()
  listeners.forEach(listener => listener(theme))
  return saved
}

function onSystemChange(): void {
  if (chosenTheme === null) listeners.forEach(listener => listener(getTheme()))
}

export function subscribeTheme(listener: (theme: Theme) => void): () => void {
  if (listeners.size === 0) systemTheme.addEventListener('change', onSystemChange)
  listeners.add(listener)
  listener(getTheme())
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) systemTheme.removeEventListener('change', onSystemChange)
  }
}

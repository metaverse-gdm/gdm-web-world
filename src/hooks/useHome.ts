import { useLayoutEffect, useState } from 'preact/hooks'
import { homeStore } from '../lib/launcher/homeStore'
import { createLocalPreferences, subscribeFavorites } from '../lib/localPreferences'

export function useHomeState() {
  const [state, setState] = useState(homeStore.get)
  useLayoutEffect(() => {
    const update = () => setState(homeStore.get())
    update()
    return homeStore.subscribe(update)
  }, [])
  return state
}

/** Favorites without the runtime: they live in this browser. */
export function useFavorites() {
  const [preferences] = useState(createLocalPreferences)
  const [, setVersion] = useState(0)
  useLayoutEffect(() => subscribeFavorites(() => setVersion(version => version + 1)), [])
  return preferences
}

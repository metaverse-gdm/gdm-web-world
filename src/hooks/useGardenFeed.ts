import { useEffect, useState } from 'preact/hooks'
import { useAdultSettings } from './useAdultSettings'
import { gardenEvents } from '../lib/gardenFeed'
import type { GardenEvent, GardenFeedOptions } from '../lib/gardenFeed'
import { getPreviousVisit } from '../lib/lastVisit'
import type { Runtime } from '../lib/runtime'

/** Defaults to events since this session's previous visit, for the local viewer. */
export function useGardenFeed(runtime: Runtime, options: GardenFeedOptions = {}): GardenEvent[] {
  const [, refresh] = useState(0)
  useEffect(() => {
    const update = () => refresh(value => value + 1)
    const unsubscribe = runtime.subscribe(update)
    update()
    return unsubscribe
  }, [runtime])
  const adult = useAdultSettings()
  return gardenEvents(runtime.getCatalog(), {
    since: getPreviousVisit(), viewerDid: runtime.getSelf().id, adult, ...options,
  })
}

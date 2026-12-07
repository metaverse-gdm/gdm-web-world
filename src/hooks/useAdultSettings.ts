import { useEffect, useState } from 'preact/hooks'
import { mediaAccess, readAdultSettings, subscribeAdultSettings } from '../lib/adultContent'
import type { AdultSettings, MediaAccess } from '../lib/adultContent'
import type { ProjectFields } from '../lib/wires'

/** The viewer's own adult-content choice, kept on this device and shared by every open view. */
export function useAdultSettings(): AdultSettings {
  const [settings, setSettings] = useState(readAdultSettings)
  useEffect(() => {
    const update = () => setSettings(previous => {
      const next = readAdultSettings()
      return previous.confirmed === next.confirmed && previous.mode === next.mode ? previous : next
    })
    update()
    return subscribeAdultSettings(update)
  }, [])
  return settings
}

export function useMediaAccess(project: Pick<ProjectFields, 'contentRating'>): MediaAccess {
  return mediaAccess(project, useAdultSettings())
}

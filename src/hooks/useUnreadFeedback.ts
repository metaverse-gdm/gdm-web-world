import { useEffect, useState } from 'preact/hooks'
import type { Runtime } from '../lib/runtime'
import { subscribeConfirmedFeedback, unreadFeedback } from '../lib/unreadFeedback'
import type { FeedbackEvent } from '../lib/unreadFeedback'
import { useAdultSettings } from './useAdultSettings'

/** Unconfirmed feedback on the viewer's own works. Callers re-render on catalog changes themselves. */
export function useUnreadFeedback(runtime: Runtime | undefined): FeedbackEvent[] {
  const [, refresh] = useState(0)
  useEffect(() => subscribeConfirmedFeedback(() => refresh(value => value + 1)), [])
  const adult = useAdultSettings()
  return runtime ? unreadFeedback(runtime.getCatalog(), runtime.getSelf().id, adult) : []
}

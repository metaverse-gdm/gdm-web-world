import { useMessages } from '../i18n'
import { waitingWorks } from '../lib/catalogStore'
import type { Runtime } from '../lib/runtime'
import type { Visibility } from '../lib/wires'
import { Icon } from './Icon'

/** Marks a work that only members or one group can see. */
export function VisibilityBadge({ visibility }: { visibility?: Visibility }) {
  const t = useMessages()
  return visibility ? <span class="visibility-badge"><Icon name="lock" />{t.visibility[visibility]}</span> : null
}

/** Works shared with this person whose key has not reached this device yet. */
export function SealedWaiting({ runtime }: { runtime?: Runtime }) {
  const t = useMessages()
  const count = runtime ? waitingWorks(runtime.getCatalog(), () => runtime.getSelf().id) : 0
  return count ? <p class="muted sealed-waiting" role="status"><Icon name="lock" />{t.visibility.waiting(count)}</p> : null
}

import { MEETUP_JOIN_URL } from '../config'
import { useMessages } from '../i18n'
import { Icon } from './Icon'

/** One quiet line about the VRChat meetup. Dates stay on the official site, which computes the next one. */
export function MeetupNote() {
  const t = useMessages()
  return <p class="meetup-note">
    <span>{t.meetup.intro}</span>
    <a href={MEETUP_JOIN_URL} target="_blank" rel="noopener noreferrer">
      {t.meetup.howToJoin}<Icon name="external" /><span class="sr-only">{t.opensInNewTab}</span>
    </a>
  </p>
}

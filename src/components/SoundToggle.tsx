import { useMessages } from '../i18n'
import { Icon } from './Icon'

export type SoundControl = { enabled: boolean; pulse: boolean; toggle(): void }

export function SoundToggle({ enabled, pulse, toggle }: SoundControl) {
  const t = useMessages()
  const label = enabled ? t.soundOff : t.soundOn
  return <button class="icon-button sound-toggle" type="button" aria-label={label} data-tooltip={label}
    data-pulse={pulse} onClick={toggle}><Icon name={enabled ? 'speaker' : 'speakerOff'} /></button>
}

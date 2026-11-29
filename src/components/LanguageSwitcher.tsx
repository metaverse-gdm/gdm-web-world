import { documentLanguages, languageNames, languages, languageShortNames } from '../i18n'
import type { Language } from '../i18n'

export type LanguageStatus = { mark: string; label: string; original: boolean; state: 'empty' | 'partial' | 'complete' | 'error' }
type Props = {
  value: Language; label: string; onChange(language: Language): void
} & ({ mode?: 'group' } | {
  mode: 'tabs'; tabId(language: Language): string; panelId(language: Language): string
  status(language: Language): LanguageStatus
})

/** Same segmented control; content tabs retain roving focus independently of the UI language. */
export function LanguageSwitcher(props: Props) {
  const { value, label, onChange } = props
  return <div class={`language-switcher${props.mode === 'tabs' ? ' language-switcher-tabs' : ''}`}
    role={props.mode === 'tabs' ? 'tablist' : 'group'} aria-label={label}>
    {languages.map((language, index) => {
      const selected = value === language
      const status = props.mode === 'tabs' ? props.status(language) : undefined
      return <button key={language} type="button" lang={documentLanguages[language]}
        aria-pressed={props.mode !== 'tabs' ? selected : undefined}
        role={props.mode === 'tabs' ? 'tab' : undefined}
        id={props.mode === 'tabs' ? props.tabId(language) : undefined}
        aria-controls={props.mode === 'tabs' ? props.panelId(language) : undefined}
        aria-selected={props.mode === 'tabs' ? selected : undefined}
        tabIndex={props.mode === 'tabs' ? selected ? 0 : -1 : undefined}
        data-state={status?.state} data-original={status?.original}
        aria-label={status ? `${languageNames[language]} · ${status.label}` : undefined}
        title={status ? `${languageNames[language]} · ${status.label}` : undefined}
        data-tooltip={status ? undefined : languageNames[language]}
        onClick={() => onChange(language)} onKeyDown={event => {
          if (props.mode !== 'tabs') return
          const next = event.key === 'ArrowLeft' ? (index + languages.length - 1) % languages.length
            : event.key === 'ArrowRight' ? (index + 1) % languages.length
              : event.key === 'Home' ? 0 : event.key === 'End' ? languages.length - 1 : undefined
          if (next === undefined) return
          event.preventDefault()
          onChange(languages[next])
          document.getElementById(props.tabId(languages[next]))?.focus()
        }}>
        {status?.original && <span class="language-original-mark" aria-hidden="true">◆</span>}
        {languageShortNames[language]}{status && <span class="language-status-mark" aria-hidden="true">{status.mark}</span>}
      </button>
    })}
  </div>
}

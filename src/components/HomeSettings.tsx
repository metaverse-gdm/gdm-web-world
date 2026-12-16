import { useState } from 'preact/hooks'
import { useMessages } from '../i18n'
import { exportHome, MAX_IMPORT_BYTES, mergeImport, parseImport, previewImport } from '../lib/launcher/homeTransfer'
import type { ImportData, ImportMode } from '../lib/launcher/homeTransfer'
import { homeStore, isDisplayableBackground, MAX_BACKGROUND } from '../lib/launcher/homeStore'
import { unmovedFavorites } from '../lib/launcher/favoriteMigration'
import type { HomeSettings } from '../lib/launcher/homeStore'
import type { createLocalPreferences } from '../lib/localPreferences'
import { clearTheme, setTheme } from '../theme'
import { ErrorText } from './common'

const TC_HOME_URL = 'https://tik-choco.github.io/tc-home/'
type FavoritePreferences = ReturnType<typeof createLocalPreferences>

function BackgroundForm({ value }: { value: string }) {
  const t = useMessages()
  const mist = value.startsWith('mist:')
  const [input, setInput] = useState(mist ? '' : value)
  const [invalid, setInvalid] = useState(false)
  return <form class="home-background-form" noValidate onSubmit={event => {
    event.preventDefault()
    const next = input.trim()
    // An empty field must not discard a mist reference that is only kept, not shown.
    if (!next && mist) return
    const valid = !next || next.length <= MAX_BACKGROUND && isDisplayableBackground(next)
    setInvalid(!valid)
    if (valid) homeStore.setSettings({ backgroundUrl: next })
  }}>
    <label>{t.home.background}
      <input type="url" name="background" value={input} placeholder="https://" aria-invalid={invalid}
        onInput={event => setInput(event.currentTarget.value)} />
    </label>
    {mist && <p class="muted home-mist-note">{t.home.mistBackground}</p>}
    <ErrorText message={invalid ? t.home.backgroundInvalid : ''} />
    <div class="actions">
      <button type="submit">{t.home.apply}</button>
      {value && <button type="button" class="home-background-clear" onClick={() => {
        setInput('')
        homeStore.setSettings({ backgroundUrl: '' })
      }}>{t.home.removeBackground}</button>}
    </div>
  </form>
}

function Transfer({ preferences }: { preferences: FavoritePreferences }) {
  const t = useMessages()
  const [text, setText] = useState('')
  const [data, setData] = useState<ImportData>()
  const [error, setError] = useState('')
  const [useImportedTheme, setUseImportedTheme] = useState(true)
  const [done, setDone] = useState<{ added: number; fromTcHome: boolean; mistBackground: boolean; themeSaved: boolean }>()

  function inspect(source: string) {
    setDone(undefined)
    const result = parseImport(source)
    if ('error' in result) {
      setData(undefined)
      setError({ tooLarge: t.home.importTooLarge, invalid: t.home.importInvalid, unsupportedVersion: t.home.importUnsupported }[result.error])
    } else {
      setError('')
      // TC Home's default "auto" must not silently undo a theme chosen here.
      setUseImportedTheme(result.data.theme !== undefined && result.data.theme !== 'auto')
      setData(result.data)
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([exportHome(homeStore.get(), unmovedFavorites(preferences.getFavorites()))], { type: 'application/json' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'gdm-world-home.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function apply(mode: ImportMode) {
    if (!data) return
    const { added } = previewImport(homeStore.get(), data, preferences.getFavorites())
    // HOME moves the favorites to shortcuts when it renders.
    if (!preferences.importFavorites(data.favorites, () => homeStore.trySet(mergeImport(homeStore.get(), data, mode)))) {
      // The preview stays open, so the same data can be tried again.
      setError(t.home.importNotSaved)
      return
    }
    let themeSaved = true
    if (data.theme && useImportedTheme) themeSaved = data.theme === 'auto' ? clearTheme() : setTheme(data.theme)
    setError('')
    setData(undefined)
    setText('')
    setDone({ added, fromTcHome: data.fromTcHome, mistBackground: data.mistBackground, themeSaved })
  }

  const preview = data && previewImport(homeStore.get(), data, preferences.getFavorites())
  return <div class="form-stack home-transfer">
    <h3>{t.home.transfer}</h3>
    <p class="muted">{t.home.transferHint}</p>
    <p class="muted home-transfer-unavailable">{t.home.transferUnavailable}</p>
    <p><a class="home-tc-link" href={TC_HOME_URL} target="_blank" rel="noopener noreferrer">
      {t.home.openTcHome}<span class="sr-only">{t.opensInNewTab}</span>
    </a></p>
    <div class="actions"><button type="button" class="home-export" onClick={download}>{t.home.export}</button></div>
    <label>{t.home.importFile}
      <input type="file" accept="application/json,.json" onChange={event => {
        const input = event.currentTarget
        const file = input.files?.[0]
        if (!file) return
        input.value = ''
        if (file.size > MAX_IMPORT_BYTES) {
          setData(undefined)
          setError(t.home.importTooLarge)
        } else void file.text().then(inspect, () => setError(t.home.importInvalid))
      }} />
    </label>
    <details class="home-import-advanced">
      <summary>{t.home.importAdvanced}</summary>
      <div class="form-stack">
        <label>{t.home.importPaste}
          <textarea rows={4} value={text} onInput={event => setText(event.currentTarget.value)} />
        </label>
        <div class="actions">
          <button type="button" class="home-import-check" disabled={!text.trim()} onClick={() => inspect(text)}>{t.home.importCheck}</button>
        </div>
      </div>
    </details>
    <ErrorText message={error} />
    {data && preview && <div class="home-import-preview" role="group" aria-label={t.home.importPreview}>
      <p>{t.home.previewCounts(preview.added, preview.duplicates)}</p>
      <p>{preview.background ? t.home.previewBackgroundChanges : t.home.previewBackgroundSame}</p>
      {preview.favorites > 0 && <p>{t.home.previewFavorites(preview.favorites)}</p>}
      {preview.invalid > 0 && <p>{t.home.previewInvalid(preview.invalid)}</p>}
      {preview.removed > 0 && data.items.length > 0 && <p>{t.home.previewRemoved(preview.removed)}</p>}
      {data.mistBackground && <p class="home-import-mist" role="alert">{t.home.importMistWarning}</p>}
      {data.theme && <label class="check-row home-import-theme">
        <input type="checkbox" checked={useImportedTheme} onChange={event => setUseImportedTheme(event.currentTarget.checked)} />
        {t.home.importTheme(t.home.themes[data.theme])}
      </label>}
      <div class="actions">
        <button type="button" class="primary home-import-merge" onClick={() => apply('merge')}>{t.home.merge}</button>
        <button type="button" class="home-import-replace" disabled={!data.items.length} onClick={() => apply('replace')}>{t.home.replace}</button>
        <button type="button" onClick={() => {
          setData(undefined)
          setError('')
        }}>{t.cancel}</button>
      </div>
    </div>}
    {done && <p role="status">{[
      t.home.imported(done.added),
      done.fromTcHome && t.home.tcHomeUntouched,
      done.mistBackground && t.home.importMistHint,
      !done.themeSaved && t.home.importThemeNotSaved,
    ].filter(Boolean).join(' ')}</p>}
  </div>
}

export function HomeSettingsPanel({ settings, preferences }: { settings: HomeSettings; preferences: FavoritePreferences }) {
  const t = useMessages()
  return <section class="home-section home-settings" id="home-settings" aria-labelledby="home-settings-title">
    <h2 id="home-settings-title">{t.home.settings}</h2>
    <BackgroundForm key={settings.backgroundUrl} value={settings.backgroundUrl} />
    <fieldset class="home-tile-style">
      <legend>{t.home.tileStyle}</legend>
      {(['standard', 'frosted'] as const).map(style => <label key={style} class="check-row">
        <input type="radio" name="tile-style" value={style} checked={settings.tileStyle === style}
          onChange={() => homeStore.setSettings({ tileStyle: style })} />{t.home[style]}
      </label>)}
    </fieldset>
    <div class="home-accent-field">
      <label>{t.home.accent}
        <input type="color" value={settings.accentColor || '#eba3ba'}
          onInput={event => homeStore.setSettings({ accentColor: event.currentTarget.value })} />
      </label>
      {settings.accentColor && <button type="button" class="home-accent-reset"
        onClick={() => homeStore.setSettings({ accentColor: '' })}>{t.home.accentReset}</button>}
    </div>
    <Transfer preferences={preferences} />
  </section>
}

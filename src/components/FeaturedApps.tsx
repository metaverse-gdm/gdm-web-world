import { useContext, useId, useState } from 'preact/hooks'
import { featuredAppHref } from '../hooks/useHashRoute'
import { useMessages } from '../i18n'
import { ToastContext } from './Toast'

const lastAppKey = 'gdm-world:last-featured-app:v1'

export function FeaturedApps({ headingId, showTaskShortcuts }: { headingId?: string; showTaskShortcuts?: boolean }) {
  const t = useMessages()
  const showToast = useContext(ToastContext)
  const descriptionId = useId()
  const [manualCopy, setManualCopy] = useState<{ id: string; url: string }>()
  const [lastAppId, setLastAppId] = useState(() => {
    try { return localStorage.getItem(lastAppKey) } catch { return null }
  })
  const apps = [{
    id: 'tc-papers',
    name: 'TC Papers',
    url: 'https://tik-choco.github.io/tc-papers/',
    action: t.openFeaturedSample,
    task: t.readSamplePaper,
    description: showTaskShortcuts ? t.featuredSampleInstruction : t.featuredAppDescription,
    preview: <figure class="featured-app-preview">
      <figcaption>{t.featuredPreviewLabel}</figcaption>
      <ol class="featured-app-diagram" role="list">
        <li>{t.featuredPreviewQuestion}</li>
        <li><span aria-hidden="true">→</span>{t.featuredPreviewEvidence}</li>
      </ol>
    </figure>,
  }]

  const lastApp = apps.find(app => app.id === lastAppId)
  const rememberApp = (id: string) => {
    setLastAppId(id)
    try { localStorage.setItem(lastAppKey, id) } catch { /* Best effort. */ }
  }
  const copyLink = async (id: string, target?: HTMLElement) => {
    const url = new URL(featuredAppHref(id), location.origin + location.pathname)
    try {
      await navigator.clipboard.writeText(url.href)
      setManualCopy(undefined)
      showToast({ message: t.copied, kind: 'status', target })
    } catch {
      setManualCopy({ id, url: url.href })
    }
  }
  const titleId = headingId ?? `${descriptionId}-title`
  return <section class="featured-app-section" aria-labelledby={titleId}>
    <h2 id={titleId} tabIndex={headingId ? -1 : undefined}>{t.featuredApps}</h2>
    {showTaskShortcuts && <ul class="featured-app-tasks">
      {apps.map(({ id, url, task }) => <li key={id}>
        <a href={url} target="_blank" rel="noopener" onClick={() => rememberApp(id)}>{task}</a>
      </li>)}
      {lastApp && <li><a href={lastApp.url} target="_blank" rel="noopener"
        onClick={() => rememberApp(lastApp.id)}>{t.reopenFeaturedApp(lastApp.name)}</a></li>}
    </ul>}
    <ul class="featured-apps">
      {apps.map(({ id, name, url, action, description, preview }, index) => <li key={id}
        data-featured-app={showTaskShortcuts ? id : undefined}>
        <a href={url} target="_blank" rel="noopener" onClick={() => rememberApp(id)}
          aria-describedby={`${descriptionId}-${index}`}>{action}</a>
        <p id={`${descriptionId}-${index}`}>{description}</p>
        {preview}
        <button class="featured-app-copy" type="button" onClick={event => {
          void copyLink(id, event.currentTarget.closest('dialog') ?? undefined)
        }}>{t.copyFeaturedAppLink(name)}</button>
        {manualCopy?.id === id && <label class="featured-app-manual-copy">
          {t.featuredAppManualCopy}
          <input type="text" readOnly value={manualCopy.url} onFocus={event => event.currentTarget.select()} />
        </label>}
      </li>)}
    </ul>
  </section>
}

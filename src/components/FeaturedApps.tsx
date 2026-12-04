import { useId, useState } from 'preact/hooks'
import { useMessages } from '../i18n'

const lastAppKey = 'gdm-world:last-featured-app:v1'

export function FeaturedApps({ headingId, showTaskShortcuts }: { headingId?: string; showTaskShortcuts?: boolean }) {
  const t = useMessages()
  const descriptionId = useId()
  const [lastAppId, setLastAppId] = useState(() => {
    try { return localStorage.getItem(lastAppKey) } catch { return null }
  })
  const apps = [{
    id: 'tc-papers',
    name: 'TC Papers',
    url: 'https://tik-choco.github.io/tc-papers/',
    action: t.openFeaturedSample,
    task: t.readSamplePaper,
    description: t.featuredAppDescription,
    preview: <figure class="featured-app-preview">
      <figcaption>{t.featuredPreviewLabel}</figcaption>
      <div class="featured-app-diagram">
        <span>{t.featuredPreviewQuestion}</span>
        <span aria-hidden="true">→</span>
        <span>{t.featuredPreviewEvidence}</span>
      </div>
    </figure>,
  }]

  const lastApp = apps.find(app => app.id === lastAppId)
  const rememberApp = (id: string) => {
    setLastAppId(id)
    try { localStorage.setItem(lastAppKey, id) } catch { /* Best effort. */ }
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
      {apps.map(({ id, url, action, description, preview }, index) => <li key={id}>
        <a href={url} target="_blank" rel="noopener" onClick={() => rememberApp(id)}
          aria-describedby={`${descriptionId}-${index}`}>{action}</a>
        <p id={`${descriptionId}-${index}`}>{description}</p>
        {preview}
      </li>)}
    </ul>
  </section>
}

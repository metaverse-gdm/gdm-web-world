import { useId } from 'preact/hooks'
import { useMessages } from '../i18n'

export function FeaturedApps({ headingId, showTaskShortcuts }: { headingId?: string; showTaskShortcuts?: boolean }) {
  const t = useMessages()
  const descriptionId = useId()
  const apps = [{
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

  const titleId = headingId ?? `${descriptionId}-title`
  return <section class="featured-app-section" aria-labelledby={titleId}>
    <h2 id={titleId} tabIndex={headingId ? -1 : undefined}>{t.featuredApps}</h2>
    {showTaskShortcuts && <ul class="featured-app-tasks">
      {apps.map(({ url, task }) => <li key={url}>
        <a href={url} target="_blank" rel="noopener">{task}</a>
      </li>)}
    </ul>}
    <ul class="featured-apps">
      {apps.map(({ url, action, description, preview }, index) => <li key={url}>
        <a href={url} target="_blank" rel="noopener" aria-describedby={`${descriptionId}-${index}`}>{action}</a>
        <p id={`${descriptionId}-${index}`}>{description}</p>
        {preview}
      </li>)}
    </ul>
  </section>
}

import { useId } from 'preact/hooks'
import { useMessages } from '../i18n'

export function FeaturedApps({ headingId }: { headingId?: string }) {
  const t = useMessages()
  const descriptionId = useId()
  const apps = [{
    url: 'https://tik-choco.github.io/tc-papers/',
    action: t.openFeaturedSample,
    description: t.featuredAppDescription,
  }]

  const titleId = headingId ?? `${descriptionId}-title`
  return <section class="featured-app-section" aria-labelledby={titleId}>
    <h2 id={titleId} tabIndex={headingId ? -1 : undefined}>{t.featuredApps}</h2>
    <ul class="featured-apps">
      {apps.map(({ url, action, description }, index) => <li key={url}>
        <a href={url} target="_blank" rel="noopener" aria-describedby={`${descriptionId}-${index}`}>{action}</a>
        <p id={`${descriptionId}-${index}`}>{description}</p>
      </li>)}
    </ul>
  </section>
}

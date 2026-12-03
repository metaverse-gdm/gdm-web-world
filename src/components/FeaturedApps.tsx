import { useId } from 'preact/hooks'
import { useMessages } from '../i18n'

export function FeaturedApps() {
  const t = useMessages()
  const descriptionId = useId()
  const apps = [{
    url: 'https://tik-choco.github.io/tc-papers/',
    action: t.openFeaturedSample,
    description: t.featuredAppDescription,
  }]

  return <section class="featured-app-section" aria-labelledby={`${descriptionId}-title`}>
    <h2 id={`${descriptionId}-title`}>{t.featuredApps}</h2>
    <ul class="featured-apps">
      {apps.map(({ url, action, description }, index) => <li key={url}>
        <a href={url} target="_blank" rel="noopener" aria-describedby={`${descriptionId}-${index}`}>{action}</a>
        <p id={`${descriptionId}-${index}`}>{description}</p>
      </li>)}
    </ul>
  </section>
}

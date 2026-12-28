import { useContext, useId } from 'preact/hooks'
import { useAdultSettings } from '../hooks/useAdultSettings'
import { useCaughtUpCatalog } from '../hooks/useAwaitingFeedback'
import { feedbackHref } from '../hooks/useHashRoute'
import { documentLanguages, LanguageContext, useMessages } from '../i18n'
import { isAdultWork } from '../lib/adultContent'
import { getDisplayName } from '../lib/identity'
import { localizedProject } from '../lib/localizedProject'
import { worksAwaitingFeedback } from '../lib/nextFeedback'
import type { Runtime } from '../lib/runtime'
import { personId } from '../lib/wires'
import { AdultBadge } from './AdultGate'
import { VisibilityBadge } from './Sealed'

/** Shown once a message has been sent: new works that have had no response yet.
 * Renders nothing when there are none, or while a response may still be on its way. */
export function NextFeedback({ runtime, sentTo, sentAt }: { runtime: Runtime; sentTo: string; sentAt: number }) {
  const t = useMessages()
  const language = useContext(LanguageContext)
  const titleId = useId()
  const adult = useAdultSettings()
  const catalog = useCaughtUpCatalog(runtime)
  const works = catalog ? worksAwaitingFeedback(catalog, { self: runtime.getSelf().id, sentTo, recentAt: sentAt, adult }) : []
  if (!works.length) return null
  return <aside class="next-feedback" aria-labelledby={titleId}>
    <p id={titleId}><strong>{t.nextFeedback.title}</strong></p>
    <p>{t.nextFeedback.hint}</p>
    <ul>{works.map(project => {
      const { title, lang } = localizedProject(project, language)
      const author = getDisplayName(personId(project), runtime)
      return <li key={project.projectId}>
        <a href={feedbackHref(project.projectId)} lang={lang && documentLanguages[lang]}>{title}</a>
        {author && <bdi class="muted">{author}</bdi>}
        <VisibilityBadge visibility={project.visibility} />
        {isAdultWork(project) && <AdultBadge />}
      </li>
    })}</ul>
  </aside>
}

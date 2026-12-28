import { useContext, useEffect, useId, useLayoutEffect, useState } from 'preact/hooks'
import { useAdultSettings } from '../hooks/useAdultSettings'
import { feedbackHref } from '../hooks/useHashRoute'
import { documentLanguages, LanguageContext, useMessages } from '../i18n'
import { listedFor } from '../lib/adultContent'
import { clearFeedbackReturn, feedbackReturn, subscribeFeedbackReturn } from '../lib/feedbackReturn'
import { localizedProject } from '../lib/localizedProject'
import type { Runtime } from '../lib/runtime'

/**
 * Once approved, the way back to the work a visitor wanted to write about when they went to request membership.
 * Renders nothing until this viewer is a member and can read the work.
 */
export function FeedbackReturn({ runtime, openId, onRequestPage }: {
  runtime: Runtime
  /** The work whose message form is on screen. Reaching it as a member ends the guidance. */
  openId?: string
  /** The request form has just turned into the posting form here. */
  onRequestPage: boolean
}) {
  const t = useMessages().feedbackReturn
  const language = useContext(LanguageContext)
  const titleId = useId()
  const adult = useAdultSettings()
  const [, refresh] = useState(0)
  // Before paint, so that a dismissal right after appearing is not missed.
  useLayoutEffect(() => subscribeFeedbackReturn(() => refresh(value => value + 1)), [])
  const catalog = runtime.getCatalog()
  const projectId = feedbackReturn()
  // `catalog.projects` only holds works this viewer can read. One that is missing may still arrive, so it is kept.
  const project = projectId && catalog.roles.get(runtime.getSelf().id) ? catalog.projects.get(projectId) : undefined
  const arrived = !!project && openId === projectId
  useEffect(() => { if (arrived) clearFeedbackReturn() }, [arrived])
  const shown = !!project && !arrived && listedFor(project, adult)
  // The visitor may have scrolled down the request form, which would leave this out of sight.
  useLayoutEffect(() => { if (shown && onRequestPage) window.scrollTo(0, 0) }, [shown, onRequestPage])
  if (!shown) return null
  const { title, lang } = localizedProject(project, language)
  return <aside class="feedback-invite feedback-return" aria-labelledby={titleId}>
    <div>
      <p id={titleId} role="status"><strong>{t.title}</strong></p>
      <p lang={lang && documentLanguages[lang]}>{title}</p>
    </div>
    <div class="actions">
      <a class="button primary" href={feedbackHref(project.projectId)}>{t.open}</a>
      <button type="button" onClick={clearFeedbackReturn}>{t.dismiss}</button>
    </div>
  </aside>
}

import { useContext } from 'preact/hooks'
import { LanguageContext, useMessages, documentLanguages } from '../i18n'
import { getDisplayName, getProfile } from '../lib/identity'
import { localizedProject } from '../lib/localizedProject'
import type { Runtime } from '../lib/runtime'
import type { ProjectRecord } from '../lib/wires'
import { personId } from '../lib/wires'
import { AuthorLink } from './common'
import { ProfileLinks } from './ProfileLinks'
import { ProjectPending } from './ProjectPending'
import { FeedbackApprovalStep, ProjectReviews } from './ProjectReviews'
import { VisibilityBadge } from './Sealed'

/**
 * The entrance games link to when a player wants to write to the author.
 * Opening it is not a view of the work: never call trackProject or setPlaying from here.
 */
export function FeedbackPage({ projectId, project, runtime }: { projectId: string; project?: ProjectRecord; runtime: Runtime }) {
  const t = useMessages()
  const language = useContext(LanguageContext)
  if (!project) return <div class="empty-state"><ProjectPending projectId={projectId} runtime={runtime} /></div>
  const author = personId(project)
  const profile = getProfile(author, runtime)
  const { title, lang } = localizedProject(project, language)
  const authorLink = <AuthorLink did={author} name={getDisplayName(author, runtime)} imageCid={profile?.imageCid} legacyImage={profile?.legacyImage} />
  return <article class="content-width">
    <div class="panel detail-panel">
      <p class="muted">{t.feedback.title}</p>
      <h1 lang={lang && documentLanguages[lang]}>{title}</h1>
      {project.visibility && <p class="detail-badges"><VisibilityBadge visibility={project.visibility} /></p>}
      <dl class="project-meta"><div><dt>{t.author}</dt><dd>{authorLink}</dd></div></dl>
      <ProjectReviews key={projectId} projectId={projectId} runtime={runtime} reviewQuestion={project.reviewQuestion}
        memberOnlyNotice={<div class="feedback-notice">
          <p>{t.feedback.memberOnly}</p>
          <FeedbackApprovalStep projectId={projectId} runtime={runtime} />
          <p>{t.feedback.viaProfile}</p>
          <div class="feedback-contact">{authorLink}<ProfileLinks links={profile?.links} /></div>
        </div>} />
    </div>
  </article>
}

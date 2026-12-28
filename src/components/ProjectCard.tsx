import { useContext, useId } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { documentLanguages, LanguageContext, useMessages } from '../i18n'
import { openProjectFromCatalog } from '../hooks/useHashRoute'
import { localizedProject } from '../lib/localizedProject'
import { coverFor } from '../lib/cover'
import { isAdultWork } from '../lib/adultContent'
import { AdultBadge, AdultCover } from './AdultGate'
import { AwaitingFeedbackBadge } from './AwaitingFeedback'
import { VisibilityBadge } from './Sealed'
import { isHttpUrl, personId } from '../lib/wires'
import type { GroupView } from '../lib/catalogStore'
import type { Runtime } from '../lib/runtime'
import { getDisplayName, getProfile } from '../lib/identity'
import type { ProjectFields, ProjectRecord } from '../lib/wires'
import { AuthorLink, DateText, ExternalLink, MistlNote, Tags } from './common'
import { isMistlSite } from '../lib/mistlSite'
import { isPlayableUrl } from '../lib/playableUrl'
import { Icon } from './Icon'
import { GroupLink } from './Groups'
import { Thumbnail } from './Thumbnail'
import { ProjectReactions } from './ProjectReactions'

export function ProjectCard({ project, group, onOpen, runtime, caption, isNew, awaitsFeedback }: {
  project: ProjectRecord; group?: GroupView; onOpen(): void; runtime: Runtime
  caption?: ComponentChildren; isNew?: boolean; awaitsFeedback?: boolean
}) {
  const author = personId(project)
  return <ProjectCardView fields={project} projectId={project.projectId} updatedAt={project.updatedAt}
    authorDid={author} authorName={getDisplayName(author, runtime)} authorImageCid={getProfile(author, runtime)?.imageCid} authorLegacyImage={getProfile(author, runtime)?.legacyImage} group={group} onOpen={onOpen} runtime={runtime} caption={caption} isNew={isNew} awaitsFeedback={awaitsFeedback} />
}

export function ProjectCardView({ fields, projectId, updatedAt, authorDid, authorName, authorImageCid, authorLegacyImage, group, onOpen, runtime, preview = false, caption, isNew, awaitsFeedback }: {
  fields: ProjectFields; projectId?: string; updatedAt: number; authorDid: string; authorName?: string; authorImageCid?: string; authorLegacyImage?: boolean; group?: GroupView
  onOpen?(): void; preview?: boolean; runtime?: Runtime; caption?: ComponentChildren; isNew?: boolean; awaitsFeedback?: boolean
}) {
  const t = useMessages()
  const language = useContext(LanguageContext)
  const adult = isAdultWork(fields)
  const { title, summary, lang } = localizedProject(fields, language)
  const locale = lang && documentLanguages[lang]
  const untitled = preview && !title.trim()
  const displayTitle = untitled ? t.previewUntitled : title
  const fallbackId = useId()
  const titleId = `project-title-${projectId ?? fallbackId}`
  const url = isHttpUrl(fields.url) ? fields.url : undefined
  const gameUrl = isHttpUrl(fields.gameUrl) ? fields.gameUrl : undefined
  const playable = isPlayableUrl(gameUrl)
  const onPlay = () => {
    if (projectId) runtime?.presence.setPlaying(projectId)
    onOpen?.()
  }
  const repoUrl = preview && !isHttpUrl(fields.repoUrl) ? undefined : fields.repoUrl
  return <article class="work-card work-card--games" aria-labelledby={titleId}>
    <div class="work-visual">
      {adult ? <AdultCover decorative /> : <Thumbnail {...coverFor(fields)} title={displayTitle} decorative />}
      {caption}
      {playable && !preview && <ExternalLink href={gameUrl} className="work-play" externalIcon={false} onOpen={onPlay}>
        <Icon name="play" /><span class="sr-only">{t.play}</span>
      </ExternalLink>}
    </div>
    <div class="work-content">
      <h2 class="work-title" id={titleId} title={displayTitle} lang={untitled ? documentLanguages[language] : locale}>
        {projectId && !preview ? <a class="card-title" title={displayTitle} href={`#/p/${projectId}`} onClick={event => {
          if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          event.currentTarget.focus({ preventScroll: true })
          openProjectFromCatalog(projectId)
        }}>{displayTitle}</a> : displayTitle}
      </h2>
      <p class="work-meta">
        {isNew && <span class="new-work-badge">{t.newWork}</span>}
        {awaitsFeedback && <AwaitingFeedbackBadge />}
        <DateText at={updatedAt} dateOnly />
        <span class="sr-only">{t.author} </span>
        <AuthorLink did={authorDid} name={authorName} imageCid={authorImageCid} legacyImage={authorLegacyImage} link={!preview} />
        {group && <><span class="sr-only">{t.group} </span><GroupLink group={group} link={!preview} /></>}
        <VisibilityBadge visibility={fields.visibility} />
        {adult && <AdultBadge />}
        {fields.recruitment && <span class="recruitment-badge" title={t.recruitment.active}>{t.recruitment.active}</span>}
        <MistlNote url={gameUrl ?? url} compact />
      </p>
      <Tags tags={fields.tags} link={!preview} compact />
      <p class="work-description" lang={locale}>{summary}</p>
      {(url || gameUrl || repoUrl || runtime && projectId) && <div class="work-actions">
        {(url || gameUrl || repoUrl) && <div class="work-action-links">
          {playable && <ExternalLink href={gameUrl} className="button primary project-play-link" externalIcon={false} inert={preview} onOpen={preview ? undefined : onPlay}>
            <Icon name="play" />{t.play}
          </ExternalLink>}
          {gameUrl && !playable && <ExternalLink href={gameUrl} primary externalIcon={false} onOpen={preview ? undefined : onOpen}>{isMistlSite(gameUrl) ? t.playWithMistl : t.open}</ExternalLink>}
          {url && <ExternalLink href={url} primary={!gameUrl} externalIcon={false} onOpen={preview ? undefined : onOpen}>{gameUrl ? t.officialPage : isMistlSite(url) ? t.playWithMistl : t.open}</ExternalLink>}
          {repoUrl && <ExternalLink href={repoUrl} primary={!url && !gameUrl} externalIcon={false}>{t.repository}</ExternalLink>}
        </div>}
        {!preview && runtime && projectId && <ProjectReactions runtime={runtime} projectId={projectId} compact />}
      </div>}
    </div>
  </article>
}

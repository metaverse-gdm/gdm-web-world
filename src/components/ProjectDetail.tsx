import { useContext, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { localizedProject } from '../lib/localizedProject'
import { galleryItemsFor, previewUrlFor } from '../lib/cover'
import { isAdultWork } from '../lib/adultContent'
import { useMediaAccess } from '../hooks/useAdultSettings'
import { AdultBadge, AdultCover } from './AdultGate'
import { VisibilityBadge } from './Sealed'
import type { GroupView } from '../lib/catalogStore'
import type { Runtime } from '../lib/runtime'
import { getDisplayName, getProfile } from '../lib/identity'
import type { ProjectFields, ProjectRecord } from '../lib/wires'
import { isHttpUrl, personId } from '../lib/wires'
import { useAction } from '../hooks/useAction'
import { documentLanguages, LanguageContext, useMessages } from '../i18n'
import { AuthorLink, BackLink, ConfirmDialog, DateText, ErrorText, ExternalLink, MistlNote, Tags } from './common'
import { isMistlSite } from '../lib/mistlSite'
import { isPlayableUrl } from '../lib/playableUrl'
import { GroupLink } from './Groups'
import { Icon } from './Icon'
import { MarkdownView } from './MarkdownView'
import { MediaGallery } from './MediaGallery'
import { ProjectStats } from './ProjectStats'
import { RecruitmentDetails } from './ProjectRecruitment'
import { Thumbnail } from './Thumbnail'
import { ProjectReactions } from './ProjectReactions'
import { ProjectReviews } from './ProjectReviews'

type Props = {
  project: ProjectRecord; runtime: Runtime
  /** Opened over HOME:nothing done here reaches public stats or presence. */
  personal?: boolean
} & (
  { variant?: 'page' } | { variant: 'modal'; titleId: string; notice?: ComponentChildren; onDeleted(): void }
)

export function ProjectDetailBody({ fields, updatedAt, authorDid, authorName, authorImageCid, authorLegacyImage, group, titleId,
  headingActions, notice, afterActions, afterDescription, onOpenProject, onPlay, preview = false }: {
  fields: ProjectFields; updatedAt: number; authorDid: string; authorName?: string; authorImageCid?: string; authorLegacyImage?: boolean; group?: GroupView
  titleId?: string; headingActions?: ComponentChildren; notice?: ComponentChildren; afterActions?: ComponentChildren; afterDescription?: ComponentChildren; onOpenProject?(): void; onPlay?(): void; preview?: boolean
}) {
  const t = useMessages()
  const language = useContext(LanguageContext)
  const access = useMediaAccess(fields)
  const adult = isAdultWork(fields)
  const { title, summary, description, lang } = localizedProject(fields, language)
  const locale = lang && documentLanguages[lang]
  const untitled = preview && !title.trim()
  const displayTitle = untitled ? t.previewUntitled : title
  const url = isHttpUrl(fields.url) ? fields.url : undefined
  const gameUrl = isHttpUrl(fields.gameUrl) ? fields.gameUrl : undefined
  const playable = isPlayableUrl(gameUrl)
  const previewUrl = adult ? undefined : previewUrlFor(fields)
  const repoUrl = preview && !isHttpUrl(fields.repoUrl) ? undefined : fields.repoUrl
  return <div class="panel detail-panel">
    <div class="row-between detail-heading">
      <h1 id={titleId} lang={untitled ? documentLanguages[language] : locale}>{displayTitle}</h1>
      {headingActions}
    </div>
    {notice}
    {(adult || fields.visibility) && <p class="detail-badges"><VisibilityBadge visibility={fields.visibility} />{adult && <AdultBadge />}</p>}
    <p class="lead" lang={locale}>{summary}</p>
    <Tags tags={fields.tags} link={!preview} />
    <dl class="project-meta">
      <div><dt>{t.author}</dt><dd><AuthorLink did={authorDid} name={authorName} imageCid={authorImageCid} legacyImage={authorLegacyImage} link={!preview} /></dd></div>
      {group && <div><dt>{t.group}</dt><dd><GroupLink group={group} link={!preview} /></dd></div>}
      <div><dt>{t.updated}</dt><dd><DateText at={updatedAt} dateOnly /></dd></div>
    </dl>
    {access === 'blocked' ? <AdultCover />
      : <>
        {fields.media?.length
          ? <MediaGallery items={galleryItemsFor(fields)} title={displayTitle} lang={locale} noLinkPreview={adult || !!fields.visibility} blur={access === 'blur'} />
          : (fields.thumbnailCid || fields.thumbnailUrl || previewUrl) && <Thumbnail cid={fields.thumbnailCid} url={fields.thumbnailUrl}
            projectUrl={previewUrl} title={displayTitle} blur={access === 'blur'} />}
        {access === 'blur' && <p class="adult-blur-note">{t.adult.blurredNote}</p>}
      </>}
    {(url || gameUrl || repoUrl) && <div class="actions">
      {playable && <ExternalLink href={gameUrl} className="button primary project-play-link" inert={preview} onOpen={preview ? undefined : () => { onPlay?.(); onOpenProject?.() }}>
        <Icon name="play" />{t.play}
      </ExternalLink>}
      {gameUrl && !playable && <ExternalLink href={gameUrl} primary onOpen={preview ? undefined : onOpenProject}>{isMistlSite(gameUrl) ? t.playWithMistl : t.open}</ExternalLink>}
      {url && <ExternalLink href={url} primary={!gameUrl} onOpen={preview ? undefined : onOpenProject}>{gameUrl ? t.officialPage : isMistlSite(url) ? t.playWithMistl : t.open}</ExternalLink>}
      {repoUrl && <ExternalLink href={repoUrl}>{t.repository}</ExternalLink>}
    </div>}
    <MistlNote url={gameUrl ?? url} />
    {afterActions}
    {fields.recruitment && <RecruitmentDetails recruitment={fields.recruitment} />}
    {description && <div class="description" lang={locale}><MarkdownView text={description} tables /></div>}
    {afterDescription}
  </div>
}

export function ProjectDetail(props: Props) {
  const { project, runtime, variant, personal = false } = props
  const t = useMessages()
  const action = useAction()
  const [opener, setOpener] = useState<HTMLButtonElement>()
  const self = runtime.getSelf().id
  const author = personId(project)
  const group = runtime.groupFor(project)
  const role = runtime.getCatalog().roles.get(self)
  const edit = role && self === author
  const remove = edit || role === 'admin'
  const stats = variant === 'modal' && (self === author || role === 'admin') ? runtime.getProjectStats(project.projectId) : undefined
  return <article class={variant === 'modal' ? 'detail' : 'detail content-width'}>
    {variant !== 'modal' && <BackLink />}
    <ProjectDetailBody key={project.projectId} fields={project} updatedAt={project.updatedAt} authorDid={author}
    authorName={getDisplayName(author, runtime)} authorImageCid={getProfile(author, runtime)?.imageCid} authorLegacyImage={getProfile(author, runtime)?.legacyImage} group={group} titleId={variant === 'modal' ? props.titleId : undefined}
      notice={variant === 'modal' && props.notice}
      onOpenProject={personal ? undefined : () => runtime.trackProject(project.projectId, 'click')}
      onPlay={personal ? undefined : () => runtime.presence.setPlaying(project.projectId)}
      headingActions={(edit || remove) && <div class="actions">
        {edit && <a class="icon-button" href={`#/edit/${project.projectId}`} aria-label={t.edit} data-tooltip={t.edit}><Icon name="edit" /></a>}
        {remove && <button type="button" class="icon-button danger" aria-label={t.remove} data-tooltip={t.remove}
          disabled={action.busy} onClick={event => setOpener(event.currentTarget)}><Icon name="trash" /></button>}
      </div>}
      afterActions={<><ProjectReactions runtime={runtime} projectId={project.projectId} /><ErrorText message={action.error} />{stats && <ProjectStats stats={stats} />}</>}
      afterDescription={<ProjectReviews runtime={runtime} projectId={project.projectId} reviewQuestion={project.reviewQuestion} />} />
    {opener && <ConfirmDialog message={t.confirmDelete} confirm={t.remove} opener={opener} onClose={accepted => {
      setOpener(undefined)
      if (accepted) void action.run(async () => {
        await runtime.deleteProject(project.projectId)
        if (variant === 'modal') props.onDeleted()
        else location.hash = '#/'
      })
    }} />}
  </article>
}

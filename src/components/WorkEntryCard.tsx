import type { ComponentChildren } from 'preact'
import { openProjectFromCatalog } from '../hooks/useHashRoute'
import { useMessages } from '../i18n'
import type { WorkEntry } from '../lib/launcher/discover'
import { HomeToggle } from './AddToHome'
import { LauncherIcon } from './LauncherIcon'
import { isAdultWork } from '../lib/adultContent'
import { AdultBadge } from './AdultGate'
import { AwaitingFeedbackBadge } from './AwaitingFeedback'
import { VisibilityBadge } from './Sealed'

export function DetailLink({ projectId, title, className = 'home-detail-link', description, children }: {
  projectId: string; title: string; className?: string; description?: string; children?: ComponentChildren
}) {
  const t = useMessages()
  return <a class={className} href={`#/p/${projectId}`} aria-label={`${t.home.details}: ${title}`} title={description}
    draggable={false} onClick={event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      event.currentTarget.focus({ preventScroll: true })
      openProjectFromCatalog(projectId)
    }}>{children ?? t.home.details}</a>
}

export function WorkEntryCard({ entry, isNew, awaitsFeedback = false }: { entry: WorkEntry; isNew: boolean; awaitsFeedback?: boolean }) {
  const t = useMessages()
  const { title, url, projectId, project, device, ai, aiSplit } = entry
  const description = entry.description || entry.firstRun || entry.source
  return <li class="works-card" data-work={entry.workId} data-project={projectId} title={isNew ? `${t.newWork} · ${description}` : description}>
    <LauncherIcon title={title} url={url} projectId={projectId} project={project} />
    <div class="works-copy">
      <h2>
        {projectId ? <DetailLink projectId={projectId} title={title} className="card-title">{title}</DetailLink> :
          <a class="card-title" href={url} target="_blank" rel="noopener noreferrer"
            aria-label={`${title} ${t.opensInNewTab}`}>{title}</a>}
      </h2>
      {isNew && <span class="sr-only">{t.newWork}</span>}
      <p>{awaitsFeedback && <AwaitingFeedbackBadge />}<VisibilityBadge visibility={project?.visibility} />{project && isAdultWork(project) && <AdultBadge />}{description}</p>
      {device && <p class="works-device">{device}</p>}
      {aiSplit ? <dl class="works-ai" data-ai="optional">
        <div><dt>{t.home.aiWithout}</dt><dd>{aiSplit.url ?
          <a href={aiSplit.url} target="_blank" rel="noopener noreferrer">{aiSplit.without}<span class="sr-only"> {t.opensInNewTab}</span></a> : aiSplit.without}</dd></div>
        <div><dt>{t.home.aiWith}</dt><dd>{aiSplit.with}</dd></div>
      </dl> : ai && <p class="works-ai" data-ai={ai}>{t.home.ai[ai]}</p>}
    </div>
    <HomeToggle url={url} title={title} workId={projectId} launcher />
  </li>
}

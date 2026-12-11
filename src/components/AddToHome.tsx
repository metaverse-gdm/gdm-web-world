import { useContext, useState } from 'preact/hooks'
import { useHomeState } from '../hooks/useHome'
import { LanguageContext, useMessages } from '../i18n'
import { findHomeItem, homeStore } from '../lib/launcher/homeStore'
import { localizedProject } from '../lib/localizedProject'
import { isHttpUrl } from '../lib/wires'
import type { ProjectRecord } from '../lib/wires'
import { ConfirmDialog } from './common'
import { Icon } from './Icon'

export function HomeToggle({ url, title, workId, labelled = false }: {
  url: string; title: string; workId?: string; labelled?: boolean
}) {
  const t = useMessages()
  const item = findHomeItem(useHomeState().items, url, workId)
  const [opener, setOpener] = useState<HTMLButtonElement>()
  const label = item ? t.home.removeFromHome : t.home.addToHome
  return <>
    <button type="button" class={labelled ? 'home-toggle' : 'reaction-button home-toggle'} aria-label={`${label}: ${title}`}
      aria-pressed={!!item} data-tooltip={labelled ? undefined : label}
      onClick={event => {
        if (item) setOpener(event.currentTarget)
        else homeStore.add({ url, title, workId })
      }}>
      <Icon name="home" />{labelled && (item ? t.home.onHome : t.home.addToHome)}
    </button>
    {opener && item && <ConfirmDialog message={t.home.removeConfirm(item.title)} confirm={t.remove} opener={opener}
      onClose={accepted => {
        setOpener(undefined)
        if (accepted) homeStore.remove(item.id)
      }} />}
  </>
}

/** Offered for catalog works that have somewhere to go. */
export function ProjectHomeButton({ project }: { project?: ProjectRecord }) {
  const language = useContext(LanguageContext)
  const url = project && [project.gameUrl, project.url].find(isHttpUrl)
  if (!project || !url) return null
  return <HomeToggle url={url} title={localizedProject(project, language).title} workId={project.projectId} />
}

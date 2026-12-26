import { useMessages } from '../../i18n'
import type { Runtime } from '../../lib/runtime'
import { AgentPage } from './AgentPage'
import { BoardPage } from './BoardPage'
import { LibraryHeading } from './LibraryHeading'
import { SkillsPage } from './SkillsPage'
import { ThreadPage } from './ThreadPage'

export type LibraryRoute = 'library' | 'library-thread' | 'library-skills' | 'library-agent'

function MakeTabs({ page }: { page: LibraryRoute }) {
  const t = useMessages().libraryMake
  return <nav class="library-tabs" aria-label={t.tabs}>
    <a href="#/library/skills" aria-current={page === 'library-skills' ? 'page' : undefined}>Skills</a>
    <a href="#/library/agent" aria-current={page === 'library-agent' ? 'page' : undefined}>Agent</a>
  </nav>
}

export function LibraryPage({ runtime, page, threadId }: { runtime: Runtime; page: LibraryRoute; threadId?: string }) {
  return <div class="library-page">
    {page === 'library-thread' ? <ThreadPage key={threadId} runtime={runtime} threadId={threadId!} />
      : page === 'library' ? <BoardPage runtime={runtime} />
        : <><LibraryHeading making><MakeTabs page={page} /></LibraryHeading>
          {page === 'library-skills' ? <SkillsPage runtime={runtime} /> : <AgentPage runtime={runtime} />}</>}
  </div>
}

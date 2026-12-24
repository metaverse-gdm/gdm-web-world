import { useMessages } from '../../i18n'
import type { Runtime } from '../../lib/runtime'
import { EmptyState } from '../common'
import { AgentPage } from './AgentPage'
import { BoardPage } from './BoardPage'
import { LibraryHeading } from './LibraryHeading'
import { SkillsPage } from './SkillsPage'
import { ThreadPage } from './ThreadPage'

export type LibraryRoute = 'library' | 'library-thread' | 'library-skills' | 'library-agent' | 'library-api'

function MakeTabs({ page }: { page: LibraryRoute }) {
  const t = useMessages().libraryMake
  return <nav class="library-tabs" aria-label={t.tabs}>
    <a href="#/library/skills" aria-current={page === 'library-skills' ? 'page' : undefined}>Skills</a>
    <a href="#/library/agent" aria-current={page === 'library-agent' ? 'page' : undefined}>Agent</a>
    <a href="#/library/api" aria-current={page === 'library-api' ? 'page' : undefined}>API</a>
  </nav>
}

export function LibraryPage({ runtime, page, threadId }: { runtime: Runtime; page: LibraryRoute; threadId?: string }) {
  const t = useMessages().library
  return <div class="library-page">
    {page === 'library-thread' ? <ThreadPage key={threadId} runtime={runtime} threadId={threadId!} />
      : page === 'library' ? <BoardPage runtime={runtime} />
        : <><LibraryHeading making><MakeTabs page={page} /></LibraryHeading>
          {page === 'library-skills' ? <SkillsPage runtime={runtime} />
            : page === 'library-agent' ? <AgentPage runtime={runtime} /> : <EmptyState message={t.apiPending} />}</>}
  </div>
}

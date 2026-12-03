import { render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, expect, it } from 'vitest'
import { LanguageContext, messages } from '../i18n'
import { deriveCatalog } from '../lib/catalogStore'
import { createLocalPreferences } from '../lib/localPreferences'
import type { Runtime } from '../lib/runtime'
import { makeWire } from '../lib/wires'
import { identities } from '../test/fixtures'
import { GroupPage, GroupsPage } from './Groups'
import { PeoplePage } from './PeoplePage'
import { PersonPage } from './PersonPage'
import { TagPage } from './TagPage'

const host = document.createElement('div')
afterEach(() => act(() => render(null, host)))

function runtimeFor(catalog: ReturnType<typeof deriveCatalog>, id: string) {
  return {
    getCatalog: () => catalog,
    getSelf: () => ({ id }),
    getPresence: () => undefined,
    displayNameFor: () => undefined,
    subscribe: () => () => {},
    preferences: createLocalPreferences(),
    vrm: { own: () => undefined },
  } as unknown as Runtime
}

it.each(['ja', 'en', 'zh'] as const)('offers next steps in empty directories and work lists in %s', async language => {
  const [owner, visitor] = await identities()
  const groupId = crypto.randomUUID()
  const group = await makeWire(owner, {
    type: 'gdmw:group-upsert', groupId, name: 'Train club', members: [],
    createdAt: 20, updatedAt: 20, rev: 1,
  })
  const catalog = deriveCatalog([group], [owner.did], 100)
  const visitorRuntime = runtimeFor(catalog, visitor.did)
  const ownerRuntime = runtimeFor(catalog, owner.did)
  const emptyRuntime = runtimeFor(deriveCatalog([], [], 100), visitor.did)
  const t = messages[language]
  const cases = [
    { page: <PeoplePage runtime={emptyRuntime} />, message: t.garden.noMembers, canPost: false },
    { page: <GroupsPage runtime={emptyRuntime} />, message: t.groups.empty, canPost: false },
    { page: <TagPage tag="trains" runtime={visitorRuntime} impressionsActive={false} />, message: t.noTagProjects, canPost: false },
    ...[visitorRuntime, ownerRuntime].flatMap(runtime => [
      { page: <PersonPage did={owner.did} runtime={runtime} impressionsActive={false} />, message: t.noPersonProjects, canPost: runtime === ownerRuntime },
      { page: <GroupPage groupId={groupId} runtime={runtime} impressionsActive={false} />, message: t.groups.noProjects, canPost: runtime === ownerRuntime },
    ]),
  ]
  for (const { page, message, canPost } of cases) {
    act(() => render(<LanguageContext.Provider value={language}>{page}</LanguageContext.Provider>, host))
    const empty = host.querySelector('.empty-state')
    expect(empty?.querySelector('p')?.textContent).toBe(message)
    expect(empty?.querySelector('a[href="#/works"]')?.textContent).toBe(t.garden.seeWorks)
    expect(empty?.querySelector('a[href="#/new"]')?.textContent).toBe(canPost ? t.newProject : undefined)
  }
})

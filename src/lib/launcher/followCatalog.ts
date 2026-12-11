import type { Language } from '../languages'
import type { ProjectRecord } from '../wires'
import { createLocalPreferences } from '../localPreferences'
import { catalogTarget } from './catalogTarget'
import { migrateFavorites } from './favoriteMigration'
import { homeStore } from './homeStore'

// One instance: this runs on every runtime change.
let preferences: ReturnType<typeof createLocalPreferences> | undefined

/** Brings the personal data up to date with a catalog that just arrived or changed. */
export function followCatalog(projects: ReadonlyMap<string, ProjectRecord>, language: Language) {
  homeStore.syncWorks(workId => {
    const project = projects.get(workId)
    return project && catalogTarget(project, language)
  })
  preferences ??= createLocalPreferences()
  migrateFavorites(preferences.getFavorites(), projects, language)
}

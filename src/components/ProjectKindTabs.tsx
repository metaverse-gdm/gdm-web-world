import { useMessages } from '../i18n'
import { projectKind } from '../lib/projectKind'
import type { ProjectKind, ProjectRecord } from '../lib/wires'
import { Icon } from './Icon'

export type KindFilter = 'all' | ProjectKind

export function matchesKind(project: ProjectRecord, kind: KindFilter) {
  return kind === 'all' || projectKind(project) === kind
}

export function ProjectKindTabs({ value, onChange }: { value: KindFilter; onChange(value: KindFilter): void }) {
  const t = useMessages()
  const options = [
    ['all', 'sparkles', t.garden.all], ['game', 'gamepad', t.projectKind.game],
    ['tool', 'tool', t.projectKind.tool], ['art', 'palette', t.garden.art],
  ] as const
  return <div class="language-switcher project-kind-switcher kind-tabs" role="group" aria-label={t.projectKind.label}>
    {options.map(([kind, icon, label]) => <button key={kind} type="button" aria-pressed={value === kind}
      onClick={() => onChange(kind)}><Icon name={icon} />{label}</button>)}
  </div>
}

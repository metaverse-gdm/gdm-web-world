import type { ComponentChildren } from 'preact'
import { useMessages } from '../../i18n'
import { Icon } from '../Icon'

/** Title, the read/make switch, and whatever the current screen puts at the right end of that row. */
export function LibraryHeading({ making = false, children }: { making?: boolean; children?: ComponentChildren }) {
  const t = useMessages().library
  return <div class="library-heading">
    <h1>{t.title}</h1>
    <nav class="library-switch" aria-label={t.title}>
      <a href="#/library" aria-current={making ? undefined : 'page'}><Icon name="book" />{t.read}</a>
      <a href="#/library/skills" aria-current={making ? 'page' : undefined}><Icon name="wrench" />{t.make}</a>
    </nav>
    <div class="library-heading-end">{children}</div>
  </div>
}

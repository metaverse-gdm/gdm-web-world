import { useMessages } from '../i18n'
import type { ProjectApproval } from '../lib/mcp/write'
import { stableStringify } from '../lib/wireSign'
import { projectFieldKeys } from '../lib/wires'
import { ConfirmDialog } from './common'

/** A text-only preview deliberately avoids loading unapproved external media. */
export function McpWriteDialog({ approval, onClose }: {
  approval: ProjectApproval; onClose(accepted: boolean): void
}) {
  const t = useMessages()
  const m = t.mcp
  const { before, fields } = approval
  const labels = {
    title: t.title, summary: t.summary, description: t.description, lang: t.postLanguages, kind: t.projectKind.label,
    translations: m.translations, tags: t.tags, url: t.projectUrl, gameUrl: t.gameUrl, repoUrl: t.repoUrl,
    highlights: t.highlights, bgmUrl: t.bgm,
    thumbnailUrl: t.thumbnailUrl, thumbnailCid: t.thumbnail, media: t.projectFormTabs.media,
    groupId: t.group, recruitment: t.recruitment.title, vrchatWorld: t.projectForm.vrchatWorld,
    contentRating: t.projectForm.contentRating,
    reviewQuestion: t.reviewQuestionFromAuthor,
  }
  const display = (value: unknown) => value === undefined ? '—'
    : typeof value === 'string' ? value || '—' : JSON.stringify(value, null, 2)
  const keys = projectFieldKeys.filter(key => before
    ? stableStringify(before[key] ?? null) !== stableStringify(fields[key] ?? null)
    : fields[key] !== undefined)
  return <ConfirmDialog message={before ? m.confirmUpdate : m.confirmCreate} confirm={t.approve}
    cancelLabel={t.reject} confirmClass="primary" className="mcp-write-dialog" onClose={onClose}>
    <p class="muted">{m.fingerprint}: <code>{approval.fingerprint}</code></p>
    {approval.projectId && <p><strong>{before?.title}</strong> <code>{approval.projectId}</code></p>}
    <p class="muted">{m.confirmHint}</p>
    <dl class="mcp-write-fields">
      {keys.map(key => <div key={key}>
        <dt>{labels[key]}</dt>
        {before && <dd class="mcp-before"><span>{m.before}</span><pre>{display(before[key])}</pre></dd>}
        <dd><span>{before ? m.after : ''}</span><pre>{display(fields[key])}</pre></dd>
      </div>)}
    </dl>
    {!keys.length && <p class="muted">{m.noChanges}</p>}
  </ConfirmDialog>
}

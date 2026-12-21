import { useMessages } from '../i18n'

export function PostingApprovalNotice({ linked, pending, linkToForm = false, publicNoteId, detailed = false }: {
  linked: boolean; pending: boolean; linkToForm?: boolean; publicNoteId?: string; detailed?: boolean
}) {
  const t = useMessages()
  return <div>
    <p>{t.requestNotice}</p>
    {pending ? <p role="status">{t.requestPending}</p>
      : linkToForm ? <p><a href="#/new">{t.requestAccess}</a></p> : <p>{t.requestSteps}</p>}
    {linked && <p>{t.requestMistlRoot}</p>}
    <p class={detailed ? 'public-request-warning' : 'muted'} id={publicNoteId}>
      <strong>{t.publicRequest}</strong>{detailed && <> {t.joinGuide.publicWarning}</>}
    </p>
  </div>
}

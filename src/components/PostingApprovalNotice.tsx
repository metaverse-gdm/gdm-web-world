import { useMessages } from '../i18n'

export function PostingApprovalNotice({ linked, pending, linkToForm = false, publicNoteId }: {
  linked: boolean; pending: boolean; linkToForm?: boolean; publicNoteId?: string
}) {
  const t = useMessages()
  return <div>
    <p>{t.requestNotice}</p>
    {pending ? <p role="status">{t.requestPending}</p>
      : linkToForm ? <p><a href="#/new">{t.requestAccess}</a></p> : <p>{t.requestSteps}</p>}
    {linked && <p>{t.requestMistlRoot}</p>}
    <p class="muted" id={publicNoteId}>{t.publicRequest}</p>
  </div>
}

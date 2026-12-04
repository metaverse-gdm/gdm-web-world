import { useId, useLayoutEffect, useState } from 'preact/hooks'
import { ROOT_ADMIN_DIDS } from '../config'
import { useMessages } from '../i18n'
import { useAction } from '../hooks/useAction'
import type { Runtime } from '../lib/runtime'
import { getDisplayName, listMembers } from '../lib/identity'
import { personId, validDid } from '../lib/wires'
import type { Role } from '../lib/wires'
import { BackLink, ConfirmDialog, DateText, ErrorText, PersonName } from './common'
import { InfoHint } from './InfoHint'
import { Select } from './Select'
import { ValidatedForm } from './ValidatedForm'

export function AdminPage({ runtime }: { runtime: Runtime }) {
  const t = useMessages()
  const action = useAction()
  const didInputId = useId()
  const didErrorId = useId()
  const [invalidDidInput, setInvalidDidInput] = useState<HTMLInputElement>()
  useLayoutEffect(() => { invalidDidInput?.focus() }, [invalidDidInput])
  const [roleToGrant, setRoleToGrant] = useState<Role>('member')
  const [revocation, setRevocation] = useState<{ did: string; opener: HTMLButtonElement }>()
  const requests = runtime.getRequests()
  const leaves = runtime.getKnownLeaves()
  const approved = listMembers(runtime)
    .sort(({ did: a }, { did: b }) => Number(ROOT_ADMIN_DIDS.includes(b)) - Number(ROOT_ADMIN_DIDS.includes(a)) || a.localeCompare(b))

  return <section class="screen-stack" aria-label={t.admin}>
    <BackLink />
    <ErrorText message={action.error} />
    <div class="admin-layout">
      <section class="panel">
        <h2>{t.requests}</h2>
        {requests.length === 0 ? <div class="empty-state">
          <h3>{t.noRequests}</h3>
          <p>{t.noRequestsHelp}</p>
          <a class="button" href="#/">{t.openCommunityHome}</a>
        </div>
          : <ul class="admin-list">{requests.map(request => {
            const person = personId(request)
            const name = request.displayName.trim()
            return <li key={request.signature}>
              <div class="row-between">
                <PersonName did={person} name={name} />
                <DateText at={request.requestedAt} />
              </div>
              {person !== request.fromId && <div class="muted">{t.browserDid} <code>{request.fromId}</code></div>}
              {request.message && <p class="request-message">{request.message}</p>}
              <div class="actions">
                <button disabled={action.busy} aria-label={t.requestAction(t.approveMember, name || person)}
                  onClick={() => { void action.run(() => runtime.approve(person, 'member', request.signature)) }}>{t.approveMember}</button>
                <button disabled={action.busy} aria-label={t.requestAction(t.approveAdmin, name || person)}
                  onClick={() => { void action.run(() => runtime.approve(person, 'admin', request.signature)) }}>{t.approveAdmin}</button>
                <button class="danger" disabled={action.busy} aria-label={t.requestAction(t.reject, name || person)}
                  onClick={() => { void action.run(() => runtime.reject(person, request.signature)) }}>{t.reject}</button>
              </div>
            </li>
          })}</ul>}
      </section>
      <ValidatedForm class="panel" onSubmit={event => {
        event.preventDefault()
        const form = event.currentTarget
        const data = new FormData(form)
        const did = String(data.get('did') ?? '').trim()
        if (!validDid(did)) {
          const input = form.elements.namedItem('did') as HTMLInputElement
          if (invalidDidInput === input) input.focus()
          setInvalidDidInput(input)
          return
        }
        setInvalidDidInput(undefined)
        void action.run(async () => {
          await runtime.approve(did, roleToGrant)
          form.reset()
        })
      }} onReset={() => {
        setInvalidDidInput(undefined)
        setRoleToGrant('member')
      }}>
        <h2>{t.approveByDid}</h2>
        <div>
          <div class="field-label"><label for={didInputId}>{t.subjectDid}</label><InfoHint label={t.didHelp}>{t.approveDidHint}</InfoHint></div>
          <input id={didInputId} name="did" placeholder="did:key:z6Mk…" required maxLength={80}
            aria-invalid={invalidDidInput ? true : undefined} aria-describedby={invalidDidInput ? didErrorId : undefined}
            onInput={() => setInvalidDidInput(undefined)} />
          {invalidDidInput && <p id={didErrorId} class="error" role="alert">{t.invalidDid}</p>}
        </div>
        <Select<Role> label={t.role} value={roleToGrant} onChange={setRoleToGrant} disabled={action.busy} options={[
          { value: 'member', label: t.member }, { value: 'admin', label: t.administrator },
        ]} />
        <div><button class="primary" disabled={action.busy} type="submit">{t.approve}</button></div>
      </ValidatedForm>
    </div>
    <section class="panel">
      <h2>{t.approved}</h2>
      {approved.length === 0 ? <p class="muted">{t.noApproved}</p>
        : <ul class="admin-list">{approved.map(({ did, role, profile }) => {
          const root = ROOT_ADMIN_DIDS.includes(did)
          return <li class="row-between user-row" key={did}>
            <div><strong>{root ? t.rootAdmin : role === 'admin' ? t.administrator : t.member}</strong>
                <PersonName did={did} name={getDisplayName(did, runtime)} imageCid={profile?.imageCid} legacyImage={profile?.legacyImage} links={profile?.links} />
              {[...leaves.get(did) ?? []].sort().map(leaf => <div key={leaf} class="muted">{t.browserDid} <code>{leaf}</code></div>)}
            </div>
            {!root && <button class="danger" disabled={action.busy}
              onClick={event => setRevocation({ did, opener: event.currentTarget })}>{t.revoke}</button>}
          </li>
        })}</ul>}
    </section>
    {revocation && <ConfirmDialog message={t.confirmRevoke} confirm={t.revoke} opener={revocation.opener} onClose={accepted => {
      setRevocation(undefined)
      if (accepted) void action.run(() => runtime.revoke(revocation.did))
    }} />}
  </section>
}

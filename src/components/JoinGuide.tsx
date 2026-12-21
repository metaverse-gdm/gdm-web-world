import { useId } from 'preact/hooks'
import { useMessages } from '../i18n'

/** First-time participant guide shown above the approval request form. It only explains; roles are unchanged. */
export function JoinGuide() {
  const t = useMessages().joinGuide
  const id = useId()
  return <div class="join-guide">
    <h1 id={`${id}-title`}>{t.title}</h1>
    <p>{t.lead}</p>
    <section aria-labelledby={`${id}-can`}>
      <h2 id={`${id}-can`}>{t.canTitle}</h2>
      <ul>{t.can.map(item => <li key={item}>{item}</li>)}</ul>
    </section>
    <section aria-labelledby={`${id}-why`}>
      <h2 id={`${id}-why`}>{t.whyTitle}</h2>
      <p>{t.why}</p>
    </section>
    <section aria-labelledby={`${id}-flow`}>
      <h2 id={`${id}-flow`}>{t.flowTitle}</h2>
      <ol>{t.flow.map(item => <li key={item}>{item}</li>)}</ol>
      <p class="muted">{t.flowWait}</p>
    </section>
    <section aria-labelledby={`${id}-first`}>
      <h2 id={`${id}-first`}>{t.firstTitle}</h2>
      <p>{t.first}</p>
    </section>
  </div>
}

import type { JSX } from 'preact'
import { useId } from 'preact/hooks'
import { useMessages } from '../i18n'

const install = 'npm install --save-exact @tik-choco/mistseed@0.3.1 @tik-choco/mistlib-web@0.3.1-beta.7'
const roomExample = `import { configureNode, ensureNode, acquireRoom, subscribeRoom } from "@tik-choco/mistseed";

configureNode({ app: "my-app" });
const node = await ensureNode();
const off = subscribeRoom("demo", (event, from, payload) => console.log(event, from, payload));
const lease = acquireRoom("demo");
await lease.ready;
node.sendMessage(null, new TextEncoder().encode("hello"), 0, "demo");`
const registerRoom = `mistl escrow rooms add <room>
mistl daemon stop
mistl daemon start
mistl network on`

function withInlineElements(message: string, elements: Record<string, JSX.Element>) {
  return message.split(/(\{\w+\})/).map(part => elements[part] ?? part)
}

export function DevelopersPage() {
  const { developers: t, opensInNewTab, settings } = useMessages()
  const id = useId()
  return <article class="developers-page" aria-labelledby={`${id}-title`}>
    <h1 id={`${id}-title`}>{t.title}</h1>
    <p>{t.lead}</p>
    <section aria-labelledby={`${id}-mistseed`}>
      <h2 id={`${id}-mistseed`}>{t.mistseedTitle}</h2>
      <ul>{t.mistseedFeatures.map(item => <li key={item}>{item}</li>)}</ul>
      <p>{t.mistseedUsage}</p>
      <aside class="developers-note" role="note">
        <p>{withInlineElements(t.mistseedStatus, { '{flag}': <code>--save-exact</code> })}</p>
      </aside>
      <pre tabIndex={0}><code>{install}</code></pre>
      <h3 id={`${id}-example`}>{t.exampleTitle}</h3>
      <pre tabIndex={0} aria-labelledby={`${id}-example`}><code>{`${roomExample}\n// ${t.exampleExit}`}</code></pre>
      <ul>
        <li><a href="https://www.npmjs.com/package/@tik-choco/mistseed" target="_blank" rel="noopener noreferrer">npm<span class="sr-only">{opensInNewTab}</span></a></li>
        <li><a href="https://github.com/tik-choco/mistseed" target="_blank" rel="noopener noreferrer">GitHub<span class="sr-only">{opensInNewTab}</span></a></li>
      </ul>
    </section>
    <section aria-labelledby={`${id}-escrow`}>
      <h2 id={`${id}-escrow`}>{t.escrowTitle}</h2>
      <p>{t.escrowIntro}</p>
      <ol>
        <li>{t.startDaemon}</li>
        <li>{withInlineElements(t.copyRoom, { '{settings}': <a href="#/settings">{settings}</a> })}</li>
        <li>{t.registerRoom}<pre tabIndex={0}><code>{registerRoom}</code></pre></li>
        <li>{withInlineElements(t.checkStatus, {
          '{network}': <code>mistl network status</code>,
          '{state}': <code>"state": "on"</code>,
          '{status}': <code>mistl escrow status</code>,
          '{slots}': <code>mistl escrow slots &lt;room&gt;</code>,
        })}</li>
        <li>{withInlineElements(t.removeRoom, { '{command}': <code>mistl escrow rooms remove &lt;room&gt;</code> })}</li>
      </ol>
      <section aria-labelledby={`${id}-contents`}>
        <h3 id={`${id}-contents`}>{t.contentsTitle}</h3>
        <p>{t.escrowContents}</p>
      </section>
      <section class="developers-warning" aria-labelledby={`${id}-warning`}>
        <h3 id={`${id}-warning`}>{t.warningTitle}</h3>
        <p>{t.escrowWarning}</p>
      </section>
      <p>{withInlineElements(t.compatibility, {
        '{doc}': <a href="https://github.com/metaverse-gdm/gdm-web-world/blob/main/docs/mistl-compatibility.md" target="_blank" rel="noopener noreferrer">
          <code>docs/mistl-compatibility.md</code><span class="sr-only">{opensInNewTab}</span>
        </a>,
      })}</p>
    </section>
  </article>
}

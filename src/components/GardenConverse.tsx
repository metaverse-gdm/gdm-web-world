import { useContext, useEffect, useState } from 'preact/hooks'
import { personHref } from '../hooks/useHashRoute'
import { LanguageContext, useMessages } from '../i18n'
import { aiConfigured } from '../lib/ai/settings'
import { getDisplayName } from '../lib/identity'
import type { Runtime } from '../lib/runtime'
import { omitDids, standInContext } from '../lib/standin/context'
import { availableStandIn } from '../lib/standin/standin'
import { CONVERSE_COOLDOWN_MS, conversationAvailable, standInConversation } from '../lib/standin/standinConverse'
import type { GardenMember } from './GardenMembers'
import { Icon } from './Icon'
import { InfoHint } from './InfoHint'

export function GardenConverse({ members, runtime }: { members: GardenMember[]; runtime: Runtime }) {
  const t = useMessages(), lang = useContext(LanguageContext)
  const viewer = runtime.getSelf().id
  const catalog = runtime.getCatalog()
  const configured = aiConfigured()
  const eligible = members.flatMap(member => {
    const record = availableStandIn(catalog, member.did, member.did === viewer || !!member.presence)
    return record ? [{ did: member.did, signature: record.signature }] : []
  })
  const eligibilityKey = JSON.stringify(eligible)
  const [conversation, setConversation] = useState<Awaited<ReturnType<typeof standInConversation>>>()
  const [expanded, setExpanded] = useState(() => !window.matchMedia('(max-width: 600px)').matches)
  const greeting = t.standin.greeting, unnamed = t.unnamedPerson
  useEffect(() => {
    let active = true
    async function generate() {
      if (document.hidden) return
      const catalog = runtime.getCatalog()
      const ids: { did: string; signature: string }[] = JSON.parse(eligibilityKey)
      const speakers = ids.flatMap(({ did }) => {
        const record = availableStandIn(catalog, did, did === viewer || !!runtime.getPresence(did))
        return record ? [{ did, signature: record.signature, pack: record.pack ?? [],
          context: standInContext(catalog, did, record, getDisplayName(did, runtime) ?? unnamed) }] : []
      })
      const result = await standInConversation(viewer, speakers, lang, greeting, configured ? async messages => {
        const { requestChatCompletion } = await import('../lib/ai/llm')
        if (!active || speakers.some(side => availableStandIn(runtime.getCatalog(), side.did, !!runtime.getPresence(side.did))?.signature !== side.signature)) throw new Error()
        return requestChatCompletion(messages)
      } : undefined)
      if (active) setConversation(result)
    }
    const delay = setTimeout(() => { void generate() }, 1400)
    const interval = setInterval(() => { void generate() }, CONVERSE_COOLDOWN_MS)
    const onVisible = () => { if (!document.hidden) void generate() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      active = false; clearTimeout(delay); clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [runtime, viewer, eligibilityKey, lang, greeting, unnamed, configured])
  if (!conversation || !conversationAvailable(conversation, eligible)) return null
  return <div class="garden-converse">
    <details open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary><Icon name="chat" />{t.standin.conversation}<span class="standin-badge">{t.standin.badge}</span></summary>
      <div class="garden-converse-lines">
        {conversation.lines.map((line, index) => {
          const did = conversation.pair[line.speaker]
          return <div class="standin-bubble" key={index} data-user={line.speaker === 1}>
            <span><a href={personHref(did)}>{omitDids(getDisplayName(did, runtime) ?? unnamed)}</a> · {t.standin.replyLabel}</span>
            <p>{line.text}</p>
          </div>
        })}
      </div>
    </details>
    <InfoHint>{t.standin.conversationHint}</InfoHint>
  </div>
}

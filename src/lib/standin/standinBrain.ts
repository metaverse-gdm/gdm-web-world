import type { ChatMessage } from '@tik-choco/mistai'
import { STANDIN_LIMITS } from './standin'
import { pickLine, sanitizeStandInReply } from './standinPack'

type Chat = (messages: ChatMessage[]) => Promise<string>
export type StandInReply = { text: string; fallback: boolean }

/** A single visitor's ephemeral conversation. No game proximity, memory sync or autonomous turns. */
export class StandInBrain {
  private history: ChatMessage[] = []
  private recent: number[] = []
  private busy = false
  private random: () => number

  constructor(random = Math.random) { this.random = random }

  fallback(pack: readonly string[], greeting: string): StandInReply {
    const index = pickLine(pack, this.recent, this.random())
    if (index < 0) return { text: greeting, fallback: true }
    this.recent.push(index)
    this.recent = this.recent.slice(-Math.max(1, pack.length - 1))
    return { text: sanitizeStandInReply(pack[index], STANDIN_LIMITS.replyChars) || greeting, fallback: true }
  }

  async reply(system: string, heard: string, pack: readonly string[], greeting: string, chat?: Chat): Promise<StandInReply | undefined> {
    const user = heard.trim().slice(0, STANDIN_LIMITS.heardChars)
    if (!user || this.busy) return undefined
    this.busy = true
    try {
      let reply: StandInReply | undefined
      if (chat) {
        try {
          const text = sanitizeStandInReply(await chat([{ role: 'system', content: system }, ...this.history, { role: 'user', content: user }]), STANDIN_LIMITS.replyChars)
          if (/[\p{L}\p{N}]/u.test(text)) reply = { text, fallback: false }
        } catch { /* Unavailable AI: use the owner's reviewed lines. */ }
      }
      reply ??= this.fallback(pack, greeting)
      this.history.push({ role: 'user', content: user }, { role: 'assistant', content: reply.text })
      this.history = this.history.slice(-STANDIN_LIMITS.maxHistoryTurns * 2)
      return reply
    } finally { this.busy = false }
  }
}

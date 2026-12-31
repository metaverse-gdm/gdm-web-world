// 接続がどの段階で止まったかを件数だけで数える。段階の意味は docs/first-action-baseline.md。
// 相手の公開鍵は重複を除くためにメモリーで持つだけで、出力には含めない。
import { mistSignalingConfig } from '../../src/lib/mistSignaling'

type Browser = { WebSocket: typeof WebSocket; RTCPeerConnection: typeof RTCPeerConnection }
type RelayEvent = { kind?: number; pubkey?: string; tags?: string[][] }
type Attempt = {
  startedAt: number
  offerSent?: boolean; offerReceived?: boolean; answerSent?: boolean; answerReceived?: boolean
  opened?: boolean; end?: 'timedOut' | 'closedEarly'
}
/** mistlib は 15 秒つながらない接続を閉じる。タイマーの誤差を見込んで少し短くする。 */
const TIMEOUT_MS = 14_500

/** 最初にルームへ参加する前に呼ぶ。通信の中身は変えない。 */
export function observeConnections(browser: Browser = globalThis) {
  const { discoveryKind, messageKind } = mistSignalingConfig().signaling.nostr
  const original = { WebSocket: browser.WebSocket, RTCPeerConnection: browser.RTCPeerConnection }
  const relays = new Set<WebSocket>()
  const own = new Set<string>()
  const discovered = new Set<string>()
  const live = new Set<string>()
  const replied = new Set<string>()
  const attempts: Attempt[] = []
  let localErrors = 0

  function frame(data: unknown): unknown[] {
    try {
      const value: unknown = typeof data === 'string' && JSON.parse(data)
      if (Array.isArray(value)) return value
    } catch {}
    return []
  }

  browser.WebSocket = class extends original.WebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols)
      this.addEventListener('open', () => relays.add(this))
      const current = new Set<unknown>()
      this.addEventListener('message', ({ data }) => {
        const [type, subscription, value] = frame(data)
        // EOSE より前に届くのは中継に残っていた通知で、相手がもういないことがある。
        if (type === 'EOSE') current.add(subscription)
        if (type !== 'EVENT') return
        const event = value as RelayEvent | undefined
        if (!event?.pubkey || own.has(event.pubkey)) return
        if (event.kind === discoveryKind) {
          discovered.add(event.pubkey)
          if (current.has(subscription)) live.add(event.pubkey)
        } else if (event.kind === messageKind && event.tags?.some(([name, value]) => name === 'p' && own.has(value))) replied.add(event.pubkey)
      })
    }
    send(data: Parameters<WebSocket['send']>[0]) {
      const [type, value] = frame(data)
      const pubkey = type === 'EVENT' && (value as RelayEvent | undefined)?.pubkey
      if (pubkey) own.add(pubkey)
      super.send(data)
    }
  }

  browser.RTCPeerConnection = class extends original.RTCPeerConnection {
    #attempt: Attempt = { startedAt: Date.now() }
    constructor(config?: RTCConfiguration) {
      try { super(config) } catch (error) { localErrors++; throw error }
      const attempt = this.#attempt
      attempts.push(attempt)
      this.addEventListener('signalingstatechange', () => {
        if (this.signalingState === 'have-local-offer') attempt.offerSent = true
        else if (this.signalingState === 'have-remote-offer') attempt.offerReceived = true
        else if (this.signalingState === 'stable') {
          if (this.currentRemoteDescription?.type === 'answer') attempt.answerReceived = true
          if (this.currentLocalDescription?.type === 'answer') attempt.answerSent = true
        }
      })
      this.addEventListener('datachannel', ({ channel }) => this.#watch(channel))
    }
    #watch(channel: RTCDataChannel) {
      if (channel.readyState === 'open') this.#attempt.opened = true
      else channel.addEventListener('open', () => { this.#attempt.opened = true })
    }
    createDataChannel(label: string, options?: RTCDataChannelInit) {
      const channel = super.createDataChannel(label, options)
      this.#watch(channel)
      return channel
    }
    close() {
      const attempt = this.#attempt
      if (!attempt.opened) attempt.end ??= Date.now() - attempt.startedAt >= TIMEOUT_MS ? 'timedOut' : 'closedEarly'
      super.close()
    }
  }

  const count = (test: (attempt: Attempt) => unknown) => attempts.filter(test).length
  return {
    /** 退室すると接続が閉じるので、退室の前に呼ぶ。 */
    counts: () => ({
      relays: relays.size,
      discovered: new Set([...discovered, ...replied]).size,
      live: new Set([...live, ...replied]).size,
      replied: replied.size,
      attempts: attempts.length,
      offersSent: count(attempt => attempt.offerSent),
      offersReceived: count(attempt => attempt.offerReceived),
      answersSent: count(attempt => attempt.answerSent),
      answersReceived: count(attempt => attempt.answerReceived),
      opened: count(attempt => attempt.opened),
      timedOut: count(attempt => attempt.end === 'timedOut'),
      closedEarly: count(attempt => attempt.end === 'closedEarly'),
      pending: count(attempt => !attempt.opened && !attempt.end),
      localErrors,
    }),
    restore() { Object.assign(browser, original) },
  }
}

export type Counts = ReturnType<ReturnType<typeof observeConnections>['counts']>
export type Stage = 'join' | 'discovery' | 'reply' | 'offer' | 'answer' | 'channel' | 'digest' | 'records'

/** いちばん先まで進んだ相手が、次に進めなかった段階。最後まで進んだら null。 */
export function stoppedAt({ joined, counts, connectedPeers, digestPeers, missing }: {
  joined: boolean; counts: Counts; connectedPeers: number; digestPeers: number; missing: number
}): Stage | null {
  if (!joined) return 'join'
  if (digestPeers) return missing ? 'records' : null
  if (connectedPeers || counts.opened) return 'digest'
  if (counts.answersSent || counts.answersReceived) return 'channel'
  if (counts.offersSent || counts.offersReceived) return 'answer'
  if (counts.replied) return 'offer'
  return counts.discovered ? 'reply' : 'discovery'
}

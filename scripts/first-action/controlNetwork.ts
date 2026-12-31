// 対照試験の端末を外部から切り離す。中継はページ内で代用し、公開の中継や STUN には接続しない。
type NostrEvent = { id: string; kind: number; pubkey: string; tags: string[][] }
type Filter = { kinds?: number[]; [tag: `#${string}`]: string[] | undefined }

const RELAY = 'wss://relay.invalid/'

function matches(event: NostrEvent, filter: Filter) {
  return (!filter.kinds || filter.kinds.includes(event.kind))
    && Object.entries(filter).every(([key, values]) => !key.startsWith('#')
      || event.tags.some(([name, value]) => name === key.slice(1) && (values as string[]).includes(value)))
}

/** broken は WebRTC の接続を作れない端末にする。 */
export function isolate(room: string, broken: boolean) {
  class Relay extends EventTarget {
    static readonly CONNECTING = 0
    static readonly OPEN = 1
    static readonly CLOSING = 2
    static readonly CLOSED = 3
    readonly url: string
    readonly protocol = ''
    binaryType = 'blob'
    bufferedAmount = 0
    readyState = 0
    onopen: ((event: unknown) => void) | null = null
    onmessage: ((event: unknown) => void) | null = null
    onclose: ((event: unknown) => void) | null = null
    onerror: ((event: unknown) => void) | null = null
    #channel = new BroadcastChannel(room)
    #filters = new Map<string, Filter[]>()
    constructor(url: string | URL) {
      super()
      this.url = String(url)
      this.#channel.onmessage = ({ data }) => this.#deliver(data)
      setTimeout(() => {
        if (this.readyState) return
        // 一覧にない中継（端末内の中継など）には、つながらない。
        if (this.url !== RELAY) { this.#emit('error', new Event('error')); this.close(); return }
        this.readyState = 1
        this.#emit('open', new Event('open'))
      })
    }
    #emit(type: 'open' | 'message' | 'close' | 'error', event: Event) {
      this.dispatchEvent(event)
      this[`on${type}`]?.(event)
    }
    #reply(value: unknown) {
      setTimeout(() => { if (this.readyState === 1) this.#emit('message', new MessageEvent('message', { data: JSON.stringify(value) })) })
    }
    #deliver(event: NostrEvent) {
      for (const [id, filters] of this.#filters) if (filters.some(filter => matches(event, filter))) this.#reply(['EVENT', id, event])
    }
    send(data: string) {
      const [type, value, ...filters] = JSON.parse(data)
      if (type === 'REQ') { this.#filters.set(value, filters); this.#reply(['EOSE', value]) }
      else if (type === 'CLOSE') this.#filters.delete(value)
      else if (type === 'EVENT') {
        this.#reply(['OK', value.id, true, ''])
        this.#channel.postMessage(value)
        this.#deliver(value)
      }
    }
    close() {
      if (this.readyState === 3) return
      this.readyState = 3
      this.#channel.close()
      this.#emit('close', new CloseEvent('close'))
    }
  }
  window.WebSocket = Relay as unknown as typeof WebSocket

  const load = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href)
    if (url.origin === location.origin) return load(input, init)
    if (url.pathname.endsWith('/relays.json')) return Response.json({ relays: [RELAY] })
    throw new TypeError('対照試験は外部に接続しません。')
  }

  const Connection = window.RTCPeerConnection
  window.RTCPeerConnection = class extends Connection {
    constructor(config?: RTCConfiguration) {
      if (broken) throw new DOMException('対照試験の無応答', 'OperationError')
      super({ ...config, iceServers: [] })
    }
  }
}

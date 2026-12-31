import { afterEach, expect, it, vi } from 'vitest'
import { observeConnections, stoppedAt } from './stages'
import type { Counts } from './stages'

class Socket extends EventTarget {
  sent: string[] = []
  send(data: string) { this.sent.push(data) }
}
class Channel extends EventTarget { readyState = 'connecting' }
class Connection extends EventTarget {
  signalingState = 'stable'
  currentLocalDescription: { type: string } | null = null
  currentRemoteDescription: { type: string } | null = null
  closed = false
  channel = new Channel()
  constructor(config?: { fail?: boolean }) { super(); if (config?.fail) throw new Error('dummy') }
  createDataChannel() { return this.channel }
  close() { this.closed = true }
  state(value: string) { this.signalingState = value; this.dispatchEvent(new Event('signalingstatechange')) }
}

function setup() {
  const browser = { WebSocket: Socket, RTCPeerConnection: Connection } as unknown as Parameters<typeof observeConnections>[0] & object
  const observer = observeConnections(browser)
  const connect = (config?: object) => new browser.RTCPeerConnection(config) as unknown as Connection
  const socket = new browser.WebSocket('wss://relay.invalid') as unknown as Socket
  socket.dispatchEvent(new Event('open'))
  socket.send(JSON.stringify(['EVENT', { kind: 25049, pubkey: 'dummy-self' }]))
  const receive = (...frame: unknown[]) => socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(frame) }))
  return { browser, observer, connect, socket, receive }
}
const stage = (counts: Counts, rest: Partial<Parameters<typeof stoppedAt>[0]> = {}) =>
  stoppedAt({ joined: true, counts, connectedPeers: 0, digestPeers: 0, missing: 0, ...rest })

afterEach(() => { vi.useRealTimers() })

it('separates an empty room, a leftover notice and a peer that is running', () => {
  const { browser, observer, socket, receive } = setup()
  expect(stage(observer.counts(), { joined: false })).toBe('join')
  receive('EVENT', 's', { kind: 25049, pubkey: 'dummy-self' })
  expect(observer.counts()).toMatchObject({ relays: 1, discovered: 0 })
  expect(stage(observer.counts())).toBe('discovery')

  receive('EVENT', 's', { kind: 25049, pubkey: 'dummy-old' })
  expect(observer.counts()).toMatchObject({ discovered: 1, live: 0, replied: 0 })
  expect(stage(observer.counts())).toBe('reply')

  receive('EOSE', 's')
  receive('EVENT', 's', { kind: 25049, pubkey: 'dummy-new' })
  expect(observer.counts()).toMatchObject({ discovered: 2, live: 1, replied: 0 })

  // 部屋全体に宛てた通知は、自分への応答に数えない。
  receive('EVENT', 'm', { kind: 25050, pubkey: 'dummy-new', tags: [['p', 'dummy-room']] })
  expect(observer.counts().replied).toBe(0)
  for (let i = 0; i < 2; i++) receive('EVENT', 'm', { kind: 25050, pubkey: 'dummy-new', tags: [['p', 'dummy-self']] })
  expect(observer.counts()).toMatchObject({ discovered: 2, live: 1, replied: 1 })
  expect(stage(observer.counts())).toBe('offer')

  socket.dispatchEvent(new MessageEvent('message', { data: 'broken' }))
  expect(socket.sent).toHaveLength(1)
  expect(JSON.stringify(observer.counts())).not.toContain('dummy')
  observer.restore()
  expect(browser.WebSocket).toBe(Socket)
  expect(browser.RTCPeerConnection).toBe(Connection)
})

it('counts an unanswered offer as timed out and an early close separately', () => {
  vi.useFakeTimers()
  const { observer, connect } = setup()
  const silent = connect()
  silent.state('have-local-offer')
  expect(observer.counts()).toMatchObject({ attempts: 1, offersSent: 1, answersReceived: 0, pending: 1 })
  vi.advanceTimersByTime(15_000)
  silent.close()
  connect().close()
  expect(silent.closed).toBe(true)
  expect(observer.counts()).toMatchObject({ attempts: 2, timedOut: 1, closedEarly: 1, pending: 0, opened: 0 })
  expect(stage(observer.counts())).toBe('answer')
  expect(() => connect({ fail: true })).toThrow('dummy')
  expect(observer.counts()).toMatchObject({ attempts: 2, localErrors: 1 })
})

it('follows an answered connection up to the list and the records', () => {
  const { observer, connect } = setup()
  const peer = connect()
  peer.createDataChannel()
  peer.state('have-local-offer')
  peer.state('stable') // 提案の取り消しは応答ではない。
  expect(observer.counts().answersReceived).toBe(0)
  peer.currentRemoteDescription = { type: 'answer' }
  peer.state('stable')
  expect(stage(observer.counts())).toBe('channel')
  peer.channel.dispatchEvent(new Event('open'))
  expect(observer.counts()).toMatchObject({ answersReceived: 1, opened: 1, pending: 0 })
  expect(stage(observer.counts())).toBe('digest')
  peer.close()
  expect(observer.counts()).toMatchObject({ timedOut: 0, closedEarly: 0 })
  expect(stage(observer.counts(), { digestPeers: 1, missing: 2 })).toBe('records')
  expect(stage(observer.counts(), { digestPeers: 1 })).toBeNull()
})

it('counts an offer made by the peer and the answer to it', () => {
  const { observer, connect } = setup()
  const peer = connect()
  peer.state('have-remote-offer')
  expect(stage(observer.counts())).toBe('answer')
  peer.currentLocalDescription = { type: 'answer' }
  peer.state('stable')
  const channel = Object.assign(new Channel(), { readyState: 'open' })
  peer.dispatchEvent(Object.assign(new Event('datachannel'), { channel }))
  expect(observer.counts()).toMatchObject({ offersSent: 0, offersReceived: 1, answersSent: 1, opened: 1 })
})

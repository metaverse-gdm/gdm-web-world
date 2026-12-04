import { buildAvatarMessage } from '@tik-choco/mistseed/profile'
import type { DelegationV1, DidIdentity } from '@tik-choco/mistseed/identity'
import { GLOBAL_ROOM_ID } from '../../config'
import { makeWire, personId, PRESENCE_TTL_MS } from '../wires'
import type { AvatarRightsWire } from '../wires'
import { blockedVrm } from './sharedAvatars'
import { readLocalVrm, settingKey } from './vrmSettings'
import type { LocalVrm, PreparedVrm, VrmConsent } from './vrmSettings'

type Options = {
  identity: DidIdentity; self(): { id: string; delegation?: DelegationV1 }; nodeId(): string
  approved(did: string): boolean; blocks(): ReadonlySet<string>; peers(): string[]
  sendRights(to: string, wire: AvatarRightsWire): void; sendAvatar(to: string, raw: string): void; changed(): void
}
export function createAvatarRuntime(o: Options) {
  const peers = new Map<string, { did: string; ts: number }>()
  let disposed = false, ts = 0, edit = 0, lastState: string | undefined
  const own = () => readLocalVrm(o.self().id)
  function permitted(peer: string) {
    const remote = peers.get(peer)
    return remote && remote.ts > Date.now() - PRESENCE_TTL_MS && o.approved(remote.did) ? remote.did : undefined
  }
  async function send(to: string) {
    const self = o.self(), peerId = o.nodeId()
    if (disposed || !o.approved(self.id) || !o.peers().includes(to)) return
    const identity = o.identity
    const local = own()
    const model = local && !blockedVrm(o.blocks(), local.vrmRef, local.sha256) ? local : undefined
    const recipient = permitted(to)
    const share = recipient && model
    const now = ts = Math.max(Date.now(), ts + 1)
    // An initial key-free handshake binds an approved signer to this room's transport peer.
    const [policy, avatar] = await Promise.all([
      makeWire(identity, { type: 'gdmw:avatar-rights', peerId, sentAt: now, standinVrm: !!share && share.standin,
        attested: !!share && share.verdict !== 'redistributable', ...(share && { sha256: share.sha256 }),
        ...(recipient && local !== undefined && !model && { cleared: true as const }) }),
      share ? buildAvatarMessage(identity, { roomId: GLOBAL_ROOM_ID, peerId, toPeerId: to, now, delegation: self.delegation,
        body: { vrmRef: share.vrmRef, vrmChecksum: share.sha256 } }) : undefined,
    ])
    if (disposed || o.identity !== identity || !o.peers().includes(to) || !o.approved(self.id) || self.id !== o.self().id || personId(policy) !== self.id
      || JSON.stringify(local) !== JSON.stringify(own()) || recipient !== permitted(to)
      || model && blockedVrm(o.blocks(), model.vrmRef, model.sha256)) return
    o.sendRights(to, policy)
    if (avatar && avatar.personId === self.id) o.sendAvatar(to, JSON.stringify(avatar))
  }
  function announce(peer: string) { void send(peer).catch(() => console.warn('Avatar announcement unavailable')) }
  function announceAll() { for (const peer of o.peers()) announce(peer) }
  function refresh() {
    if (disposed) return
    const did = o.self().id, model = own()
    const state = JSON.stringify([did, o.approved(did), model, model && blockedVrm(o.blocks(), model.vrmRef, model.sha256)])
    if (state !== lastState) { lastState = state; announceAll() }
  }
  function write(did: string, value: LocalVrm | null) {
    if (disposed || did !== o.self().id || !o.approved(did)) throw new Error('Avatar owner changed')
    localStorage.setItem(settingKey(did), JSON.stringify(value))
    o.changed()
    refresh()
  }
  function storage(event: StorageEvent) {
    if (event.key === settingKey(o.self().id) || event.key === null) { edit++; o.changed(); refresh() }
  }
  window.addEventListener('storage', storage)
  const interval = setInterval(announceAll, 60_000)
  return {
    own, announce, refresh,
    identify(peer: string, wire: AvatarRightsWire) {
      const did = personId(wire)
      if (wire.peerId !== peer || !o.approved(did)) return
      const old = peers.get(peer)
      if (old && old.ts >= wire.sentAt) return
      peers.set(peer, { did, ts: wire.sentAt })
      if (old?.did !== did) announce(peer)
    },
    disconnect(peer: string) { peers.delete(peer) },
    async save(draft: PreparedVrm, consent: VrmConsent) {
      const did = o.self().id, revision = ++edit
      const model = await draft.confirm(consent, sha => {
        if (disposed || revision !== edit || o.self().id !== did || !o.approved(did) || o.blocks().has(sha)) throw new Error('Avatar unavailable')
      })
      write(did, model)
    },
    standin(allowed: boolean) {
      const model = own()
      if (model) { edit++; write(o.self().id, { ...model, standin: allowed }) }
    },
    remove() { edit++; write(o.self().id, null) },
    dispose() { disposed = true; clearInterval(interval); window.removeEventListener('storage', storage); peers.clear() },
  }
}

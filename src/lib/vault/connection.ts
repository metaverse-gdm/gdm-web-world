import { createMistVaultTransport } from '@tik-choco/mistvault'
import type { EscrowTransport } from '@tik-choco/mistvault'
import { addBlob, createVaultRoomHandle, getBlob, retryNodeInitialization } from '../mistClient'
import { createConnectionBudget } from '../reconnect'

/** The bounded room joins shared by the catalog vault and the personal vault. */
export function createVaultConnection() {
  let current: ReturnType<typeof createConnectionBudget> | undefined
  return {
    transport(): EscrowTransport {
      // The SDK calls the factory for each destination and schedules its own
      // discovery probes, including immediate probes on browser events.
      const budget = current = createConnectionBudget()
      const source = createMistVaultTransport({
        createNode: createVaultRoomHandle, storageAdd: addBlob, storageGet: getBlob,
      })
      return {
        ...source,
        async join(room) {
          if (!budget.take()) throw new Error('Vault room retry is unavailable')
          try { await source.join(room) }
          finally { budget.finished() }
        },
      }
    },
    observe(status: string) {
      if (status === 'upToDate' || status === 'restored' || status === 'saved') current?.reset()
    },
    retry() {
      if (current?.exhausted()) current.reset()
      retryNodeInitialization()
    },
  }
}

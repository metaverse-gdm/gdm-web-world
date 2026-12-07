import { describe, expect, it } from 'vitest'
import { ROOT_ADMIN_DIDS } from './config'
import { isEd25519DidKey } from './crypto/didIdentity'

const DEPLOYED_ROOT = 'did:key:z6MktDjvC7wnqUP88bS8g7kAy9PHGfMzNgmfsv7V4zKWHy4G'

describe('root administrators', () => {
  it('includes the built-in root so builds without .env enable administration', () => {
    expect(isEd25519DidKey(DEPLOYED_ROOT)).toBe(true)
    expect(ROOT_ADMIN_DIDS).toContain(DEPLOYED_ROOT)
  })
})

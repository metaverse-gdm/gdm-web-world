/** Personal profiles use mistseed's shared body; approvals and groups remain GDM-specific. */
import { useEffect, useState } from 'preact/hooks'
import { useImageUrl } from '../../hooks/useImageUrl'
import type { Runtime } from '../runtime'
import * as backend from './gdmBackend'

export type { MemberView, ProfileLink, ProfilePatch, ProfileView } from './types'
export type { ProfileSource } from './gdmBackend'

export const {
  getProfile, listMembers, getDisplayName, updateMyProfile, uploadProfileImage,
  saveDisplayNamePreference, profileLimits, validateProfileLinks,
} = backend
export const subscribeProfiles = backend.subscribe

function useProfileUpdates(runtime: Runtime) {
  const [, refresh] = useState(0)
  useEffect(() => {
    const update = () => refresh(value => value + 1)
    const unsubscribe = subscribeProfiles(update, runtime)
    update()
    return unsubscribe
  }, [runtime])
}

export function useProfile(did: string, runtime: Runtime) {
  useProfileUpdates(runtime)
  return getProfile(did, runtime)
}

export function useMembers(runtime: Runtime) {
  useProfileUpdates(runtime)
  return listMembers(runtime)
}

/** Takes an image CID, not a DID; the returned URL is owned by the hook. */
export function useProfileImageUrl(cid?: string, legacyImage = false) {
  return useImageUrl(cid, legacyImage ? backend.loadLegacyProfileImage : backend.loadProfileImage)
}

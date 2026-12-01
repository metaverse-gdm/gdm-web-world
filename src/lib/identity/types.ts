import type { ProfileBody } from '@tik-choco/mistseed/profile'
export type { ProfileLink } from '@tik-choco/mistseed/profile'

export type ProfileView = ProfileBody & {
  did: string
  /** A matching signed GDM legacy CID may refer to a larger, non-square image. */
  legacyImage?: boolean
}

/** Omit fields to keep them; empty bio/links or a null image clear them. */
export type ProfilePatch = Partial<Omit<ProfileBody, 'updatedAt' | 'imageCid' | 'color' | 'emoji'>> & {
  imageCid?: string | null; color?: string | null; emoji?: string | null
}

export type MemberView = { did: string; role: 'member' | 'admin'; profile?: ProfileView }

export type ProfileLink = { url: string; label?: string }

export type ProfileView = {
  did: string
  displayName: string
  bio?: string
  imageCid?: string
  links?: ProfileLink[]
  color?: string
  emoji?: string
  updatedAt: number
}

/** Omit fields to keep them; empty bio/links or a null image clear them. */
export type ProfilePatch = Partial<Omit<ProfileView, 'did' | 'updatedAt' | 'imageCid'>> & { imageCid?: string | null }

export type MemberView = { did: string; role: 'member' | 'admin'; profile?: ProfileView }

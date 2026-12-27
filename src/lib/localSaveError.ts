/** The record is signed and shared with connected peers, but no storage on this device kept it. */
export class LocalSaveError extends Error {
  readonly reviewId?: string
  constructor(reviewId?: string) {
    super('Local storage did not keep the record')
    this.reviewId = reviewId
  }
}

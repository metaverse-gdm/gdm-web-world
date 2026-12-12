import { getImageBlob } from './imageBlobs'
import { pinBlob } from './mistClient'

export const MAX_IMAGE_UPLOAD_MB = 12
const MAX_FILE = MAX_IMAGE_UPLOAD_MB * 1024 * 1024
const MAX_BYTES = 200 * 1024
const DIMENSION = 720
// Gallery images are shown large on the detail view, so they keep more pixels.
export const MEDIA_BYTES = 480 * 1024
const MEDIA_DIMENSION = 1600

export function imageType(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  const header = new TextDecoder().decode(bytes.subarray(0, 12))
  if (header.startsWith('RIFF') && header.slice(8) === 'WEBP') return 'image/webp'
}

export const saveThumbnail = (file: File) => saveImage(file, DIMENSION, MAX_BYTES, 'gdm-world-thumbnail')
export const saveMediaImage = (file: File) => saveImage(file, MEDIA_DIMENSION, MEDIA_BYTES, 'gdm-world-media')

export class ImageUploadValidationError extends Error {
  readonly reason: 'size' | 'format' | 'read'
  readonly fileName: string

  constructor(reason: 'size' | 'format' | 'read', fileName: string) {
    super('JPEG・PNG・WebP の画像を 12 MB 以下で選んでください。')
    this.reason = reason
    this.fileName = fileName
  }
}

async function saveImage(file: File, dimension: number, maxBytes: number, name: string) {
  if (file.size > MAX_FILE) throw new ImageUploadValidationError('size', file.name)
  let header: ArrayBuffer
  try {
    header = await file.slice(0, 12).arrayBuffer()
  } catch {
    throw new ImageUploadValidationError('read', file.name)
  }
  if (!imageType(new Uint8Array(header))) throw new ImageUploadValidationError('format', file.name)
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    throw new ImageUploadValidationError('read', file.name)
  }
  try {
    const canvas = document.createElement('canvas')
    const resize = Math.min(1, dimension / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * resize))
    canvas.height = Math.max(1, Math.round(bitmap.height * resize))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('画像を縮小できませんでした。')
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.82, 0.64, 0.45]) {
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', quality))
      if (blob && blob.size <= maxBytes) {
        const bytes = new Uint8Array(await blob.arrayBuffer())
        return pinBlob(name, bytes)
      }
    }
    throw new Error('画像が大きすぎます。別の画像を選んでください。')
  } finally { bitmap.close() }
}

export const loadThumbnail = (cid: string) => loadImage(cid, MAX_BYTES)
/** Gallery blobs may be larger than thumbnails; a thumbnail cid also loads here. */
export const loadMediaImage = (cid: string) => loadImage(cid, MEDIA_BYTES)

async function loadImage(cid: string, maxBytes: number) {
  const bytes = await getImageBlob(cid)
  const type = imageType(bytes)
  if (bytes.byteLength > maxBytes || !type) throw new Error('Invalid thumbnail bytes')
  return URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type }))
}

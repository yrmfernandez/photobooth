import { findTransparentRegions, type Rect } from '../utils/geometry'

export const ACCEPTED_DESIGN_TYPES = ['image/png', 'image/jpeg']
export const MAX_DESIGN_BYTES = 30 * 1024 * 1024
export const MAX_DESIGN_DIMENSION = 10000
export const MIN_DESIGN_DIMENSION = 200

export interface ImportedImage {
  blob: Blob
  width: number
  height: number
  hasTransparency: boolean
}

export class ImageImportError extends Error {}

/** Decode a blob to an ImageBitmap (falls back to HTMLImageElement). */
export async function decodeImage(blob: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(blob)
    } catch {
      /* fall through */
    }
  }
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    await img.decode()
    return img
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function imageSize(img: ImageBitmap | HTMLImageElement): { width: number; height: number } {
  return 'naturalWidth' in img
    ? { width: img.naturalWidth, height: img.naturalHeight }
    : { width: img.width, height: img.height }
}

/** Sniff magic bytes so a renamed file can't masquerade as an image. */
async function sniffType(file: Blob): Promise<string | null> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer())
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return 'image/png'
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg'
  return null
}

/**
 * Validate an uploaded design: MIME type, magic bytes, file size and decoded
 * dimensions. Uploaded content is only ever decoded as an image.
 */
export async function importDesign(file: File): Promise<ImportedImage> {
  if (!ACCEPTED_DESIGN_TYPES.includes(file.type)) {
    throw new ImageImportError('Please choose a PNG or JPG image. Export PSD, AI, PDF or SVG designs to PNG/JPG first.')
  }
  if (file.size > MAX_DESIGN_BYTES) {
    throw new ImageImportError(`This file is too large (${Math.round(file.size / 1048576)} MB). The limit is 30 MB.`)
  }
  const sniffed = await sniffType(file)
  if (!sniffed) throw new ImageImportError('This file does not look like a valid PNG or JPG image.')

  let img: ImageBitmap | HTMLImageElement
  try {
    img = await decodeImage(file)
  } catch {
    throw new ImageImportError('This image could not be opened. It may be damaged or in an unsupported format.')
  }
  const { width, height } = imageSize(img)
  if (width > MAX_DESIGN_DIMENSION || height > MAX_DESIGN_DIMENSION) {
    throw new ImageImportError(`The image is ${width}×${height}px. Please keep each side under ${MAX_DESIGN_DIMENSION}px.`)
  }
  if (width < MIN_DESIGN_DIMENSION || height < MIN_DESIGN_DIMENSION) {
    throw new ImageImportError(`The image is only ${width}×${height}px — too small to print well.`)
  }
  const hasTransparency = sniffed === 'image/png' ? detectTransparency(img, width, height) : false
  if ('close' in img) img.close()
  return { blob: file.slice(0, file.size, sniffed), width, height, hasTransparency }
}

function sampleAlpha(img: CanvasImageSource, width: number, height: number, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(width, height))
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, w, h)
  const data = ctx.getImageData(0, 0, w, h).data
  const alpha = new Uint8ClampedArray(w * h)
  for (let i = 0; i < w * h; i++) alpha[i] = data[i * 4 + 3]
  return { alpha, w, h }
}

function detectTransparency(img: CanvasImageSource, width: number, height: number): boolean {
  const { alpha } = sampleAlpha(img, width, height, 256)
  let transparent = 0
  for (const a of alpha) if (a < 250) transparent++
  return transparent / alpha.length > 0.005
}

/** Detect transparent openings in an overlay PNG to suggest photo slots. */
export async function detectOpenings(blob: Blob): Promise<Rect[]> {
  const img = await decodeImage(blob)
  const { width, height } = imageSize(img)
  const { alpha, w, h } = sampleAlpha(img, width, height, 300)
  if ('close' in img) img.close()
  return findTransparentRegions(alpha, w, h, { minAreaRatio: 0.01, maxAreaRatio: 0.9 })
}

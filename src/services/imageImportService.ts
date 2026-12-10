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
  // Fine enough that thin gaps between neighbouring photo openings stay separate.
  const { alpha, w, h } = sampleAlpha(img, width, height, 700)
  if ('close' in img) img.close()
  return findTransparentRegions(alpha, w, h, { minAreaRatio: 0.01, maxAreaRatio: 0.9 })
}

/**
 * Make a flat colour transparent (chroma key) — for designs exported without
 * transparency, e.g. Canva Free with photo areas filled in bright green.
 * Pixels close to the key colour become fully transparent; pixels in the soft
 * band (anti-aliased sticker edges) become partly transparent with the key
 * colour removed from them, so no green halo shows over the photos.
 */
export async function keyOutColor(
  blob: Blob,
  key: { r: number; g: number; b: number },
  tolerance = 60,
  softness = 60,
): Promise<{ blob: Blob; transparentRatio: number }> {
  const img = await decodeImage(blob)
  const { width, height } = imageSize(img)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0)
  if ('close' in img) img.close()
  const data = ctx.getImageData(0, 0, width, height)
  const transparent = keyOutPixels(data.data, key, tolerance, softness)
  ctx.putImageData(data, 0, 0)
  const out = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not process the image.'))), 'image/png'),
  )
  canvas.width = canvas.height = 0
  return { blob: out, transparentRatio: transparent / (width * height) }
}

/** Pure pixel routine for keyOutColor (exported for tests). Returns the count of fully transparent pixels. */
export function keyOutPixels(
  px: Uint8ClampedArray,
  key: { r: number; g: number; b: number },
  tolerance: number,
  softness: number,
): number {
  let transparent = 0
  for (let i = 0; i < px.length; i += 4) {
    const dr = px[i] - key.r
    const dg = px[i + 1] - key.g
    const db = px[i + 2] - key.b
    const dist = Math.sqrt(dr * dr + dg * dg + db * db)
    if (dist <= tolerance) {
      px[i + 3] = 0
      transparent++
    } else if (dist < tolerance + softness) {
      const a = (dist - tolerance) / softness // 0 = key colour, 1 = foreground
      // Un-mix: pixel = a·fg + (1−a)·key  →  fg = (pixel − (1−a)·key) / a
      px[i] = clamp255((px[i] - (1 - a) * key.r) / a)
      px[i + 1] = clamp255((px[i + 1] - (1 - a) * key.g) / a)
      px[i + 2] = clamp255((px[i + 2] - (1 - a) * key.b) / a)
      px[i + 3] = Math.round(px[i + 3] * a)
    }
  }
  return transparent
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v)
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const n = parseInt(hex.replace('#', ''), 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
}

/**
 * For overlay designs: how much of each slot the design covers with opaque
 * pixels (0–1). A high value means the photo underneath will be hidden —
 * usually a placeholder picture left in the design.
 */
export async function slotCoverage(
  blob: Blob,
  slots: { id: string; x: number; y: number; width: number; height: number }[],
): Promise<Record<string, number>> {
  const img = await decodeImage(blob)
  const { width, height } = imageSize(img)
  const { alpha, w, h } = sampleAlpha(img, width, height, 400)
  if ('close' in img) img.close()
  const out: Record<string, number> = {}
  for (const s of slots) {
    // Ignore a 15% margin so stickers on the corners don't count.
    const x0 = Math.floor((s.x + s.width * 0.15) * w)
    const x1 = Math.ceil((s.x + s.width * 0.85) * w)
    const y0 = Math.floor((s.y + s.height * 0.15) * h)
    const y1 = Math.ceil((s.y + s.height * 0.85) * h)
    let opaque = 0
    let total = 0
    for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) {
      for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
        total++
        if (alpha[y * w + x] > 200) opaque++
      }
    }
    out[s.id] = total ? opaque / total : 0
  }
  return out
}

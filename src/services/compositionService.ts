import type { Template } from '../types'
import { fitImage } from '../utils/geometry'
import { profilePixels } from '../utils/printProfiles'
import { slotShot } from '../utils/shots'
import { decodeImage, imageSize } from './imageImportService'

export interface ComposeOptions {
  /** Scale factor applied to the print pixel size (1 = full print resolution). */
  scale?: number
  mimeType?: 'image/jpeg' | 'image/png'
  quality?: number
  /** Show slot outlines/numbers where a photo is missing (editor preview). */
  showEmptySlots?: boolean
}

type Drawable = ImageBitmap | HTMLImageElement

/**
 * Render a template with photos (keyed by slot id) to an off-screen canvas.
 * Layer order: background colour → background design → photos (by zIndex) → overlay design.
 */
export async function renderComposition(
  template: Template,
  photos: Record<string, Blob | Drawable | undefined>,
  opts: ComposeOptions = {},
): Promise<HTMLCanvasElement> {
  const scale = opts.scale ?? 1
  const full = profilePixels(template.profile)
  const W = Math.max(1, Math.round(full.width * scale))
  const H = Math.max(1, Math.round(full.height * scale))

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas is not available on this device.')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  ctx.fillStyle = template.backgroundColor || '#ffffff'
  ctx.fillRect(0, 0, W, H)

  const design = template.design && template.designMode !== 'none' ? await decodeImage(template.design) : undefined

  if (design && template.designMode === 'background') drawDesign(ctx, design, W, H)

  const slots = [...template.slots].sort((a, b) => a.zIndex - b.zIndex)
  for (const slot of slots) {
    const box = { x: slot.x * W, y: slot.y * H, width: slot.width * W, height: slot.height * H }
    const source = photos[slot.id]
    ctx.save()
    if (slot.rotation) {
      const cx = box.x + box.width / 2
      const cy = box.y + box.height / 2
      ctx.translate(cx, cy)
      ctx.rotate((slot.rotation * Math.PI) / 180)
      ctx.translate(-cx, -cy)
    }
    ctx.beginPath()
    ctx.rect(box.x, box.y, box.width, box.height)
    ctx.clip()
    if (source) {
      const img = source instanceof Blob ? await decodeImage(source) : source
      const { width, height } = imageSize(img)
      const { src, dst } = fitImage(width, height, box, slot.fitMode, slot.cropX, slot.cropY)
      ctx.drawImage(img, src.x, src.y, src.width, src.height, dst.x, dst.y, dst.width, dst.height)
      if (source instanceof Blob && 'close' in img) img.close()
    } else if (opts.showEmptySlots) {
      drawPlaceholder(ctx, box, slotShot(template, slot) + 1)
    }
    ctx.restore()
  }

  if (design && template.designMode === 'overlay') drawDesign(ctx, design, W, H)
  if (design && 'close' in design) design.close()
  return canvas
}

/** The design always fills the whole canvas; mismatched aspect is cropped (cover). */
function drawDesign(ctx: CanvasRenderingContext2D, design: Drawable, W: number, H: number) {
  const { width, height } = imageSize(design)
  const { src, dst } = fitImage(width, height, { x: 0, y: 0, width: W, height: H }, 'cover')
  ctx.drawImage(design, src.x, src.y, src.width, src.height, dst.x, dst.y, dst.width, dst.height)
}

function drawPlaceholder(
  ctx: CanvasRenderingContext2D,
  box: { x: number; y: number; width: number; height: number },
  n: number,
) {
  const g = ctx.createLinearGradient(box.x, box.y, box.x + box.width, box.y + box.height)
  g.addColorStop(0, '#94a3b8')
  g.addColorStop(1, '#475569')
  ctx.fillStyle = g
  ctx.fillRect(box.x, box.y, box.width, box.height)
  // Simple head-and-shoulders silhouette so alignment is easy to judge.
  const s = Math.min(box.width, box.height)
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  ctx.fillStyle = 'rgba(255,255,255,0.55)'
  ctx.beginPath()
  ctx.arc(cx, cy - s * 0.12, s * 0.16, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.ellipse(cx, cy + s * 0.32, s * 0.3, s * 0.22, 0, Math.PI, 0)
  ctx.fill()
  ctx.fillStyle = 'rgba(15,23,42,0.75)'
  ctx.font = `bold ${Math.max(12, s * 0.12)}px system-ui, sans-serif`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText(String(n), box.x + s * 0.05, box.y + s * 0.04)
}

export function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/jpeg', quality = 0.95): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not export the image.'))), type, quality),
  )
}

export async function composeToBlob(
  template: Template,
  photos: Record<string, Blob | undefined>,
  opts: ComposeOptions = {},
): Promise<{ blob: Blob; width: number; height: number }> {
  const canvas = await renderComposition(template, photos, opts)
  const mime = opts.mimeType ?? 'image/jpeg'
  const blob = await canvasToBlob(canvas, mime, opts.quality ?? 0.95)
  const result = { blob, width: canvas.width, height: canvas.height }
  canvas.width = canvas.height = 0 // release memory early on tablets
  return result
}

/** Lay two 2×6 strips side by side on a 4×6 portrait sheet for cutting. */
export async function twoUpStrip(strip: Blob, dpi: number, quality = 0.95): Promise<Blob> {
  const img = await decodeImage(strip)
  const W = Math.round(4 * dpi)
  const H = Math.round(6 * dpi)
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, W, H)
  ctx.drawImage(img, 0, 0, W / 2, H)
  ctx.drawImage(img, W / 2, 0, W / 2, H)
  if ('close' in img) img.close()
  return canvasToBlob(canvas, 'image/jpeg', quality)
}

import type { FitMode } from '../types'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Compute the source crop (for cover) or destination rect (for contain) that
 * places an image of size (sw, sh) into a destination box without stretching.
 * Returns source rect and destination rect suitable for ctx.drawImage.
 */
export function fitImage(
  sw: number,
  sh: number,
  box: Rect,
  mode: FitMode,
  focalX = 0.5,
  focalY = 0.5,
): { src: Rect; dst: Rect } {
  const srcRatio = sw / sh
  const boxRatio = box.width / box.height
  if (mode === 'cover') {
    let cw = sw
    let ch = sh
    if (srcRatio > boxRatio) cw = sh * boxRatio
    else ch = sw / boxRatio
    const cx = clamp((sw - cw) * focalX, 0, sw - cw)
    const cy = clamp((sh - ch) * focalY, 0, sh - ch)
    return { src: { x: cx, y: cy, width: cw, height: ch }, dst: { ...box } }
  }
  let dw = box.width
  let dh = box.height
  if (srcRatio > boxRatio) dh = box.width / srcRatio
  else dw = box.height * srcRatio
  return {
    src: { x: 0, y: 0, width: sw, height: sh },
    dst: {
      x: box.x + (box.width - dw) * focalX,
      y: box.y + (box.height - dh) * focalY,
      width: dw,
      height: dh,
    },
  }
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

/** Keep a normalized slot inside the canvas, with a minimum size. */
export function clampSlot<T extends Rect>(s: T, min = 0.02): T {
  const width = clamp(s.width, min, 1)
  const height = clamp(s.height, min, 1)
  return {
    ...s,
    width,
    height,
    x: clamp(s.x, 0, 1 - width),
    y: clamp(s.y, 0, 1 - height),
  }
}

/**
 * Find transparent "openings" in an RGBA alpha buffer. Pixels with alpha below
 * the threshold are grouped by 4-connectivity; regions that touch the image
 * edge are kept (frames often bleed to the edge) but tiny regions are ignored.
 * Returns bounding boxes normalized to 0–1.
 */
export function findTransparentRegions(
  alpha: Uint8ClampedArray | Uint8Array,
  w: number,
  h: number,
  opts: { threshold?: number; minAreaRatio?: number; maxAreaRatio?: number } = {},
): Rect[] {
  const threshold = opts.threshold ?? 32
  const minArea = (opts.minAreaRatio ?? 0.01) * w * h
  const maxArea = (opts.maxAreaRatio ?? 0.95) * w * h
  const seen = new Uint8Array(w * h)
  const out: Rect[] = []
  const stack: number[] = []
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || alpha[i] >= threshold) continue
    let minX = w, minY = h, maxX = 0, maxY = 0, count = 0
    stack.push(i)
    seen[i] = 1
    while (stack.length) {
      const p = stack.pop()!
      const px = p % w
      const py = (p - px) / w
      count++
      if (px < minX) minX = px
      if (px > maxX) maxX = px
      if (py < minY) minY = py
      if (py > maxY) maxY = py
      const neighbors = [
        px > 0 ? p - 1 : -1,
        px < w - 1 ? p + 1 : -1,
        py > 0 ? p - w : -1,
        py < h - 1 ? p + w : -1,
      ]
      for (const n of neighbors) {
        if (n >= 0 && !seen[n] && alpha[n] < threshold) {
          seen[n] = 1
          stack.push(n)
        }
      }
    }
    if (count >= minArea && count <= maxArea) {
      out.push({
        x: minX / w,
        y: minY / h,
        width: (maxX - minX + 1) / w,
        height: (maxY - minY + 1) / h,
      })
    }
  }
  // Reading order: top-to-bottom, then left-to-right.
  return out.sort((a, b) => (Math.abs(a.y - b.y) > 0.05 ? a.y - b.y : a.x - b.x))
}

/**
 * Where the printed crop of a camera frame appears on screen, when the video
 * is shown letterboxed ("object-contain") in a view of viewW×viewH.
 * slotAspect is the photo spot's width/height at print size; cropX/cropY its
 * focal point. Because the on-screen preview and the saved photo are mirrored
 * the same way, the rect needs no flipping.
 */
export function cropGuideRect(
  videoW: number,
  videoH: number,
  viewW: number,
  viewH: number,
  slotAspect: number,
  cropX = 0.5,
  cropY = 0.5,
): Rect | null {
  if (!videoW || !videoH || !viewW || !viewH || !slotAspect) return null
  const s = Math.min(viewW / videoW, viewH / videoH)
  const ox = (viewW - videoW * s) / 2
  const oy = (viewH - videoH * s) / 2
  const { src } = fitImage(videoW, videoH, { x: 0, y: 0, width: slotAspect, height: 1 }, 'cover', cropX, cropY)
  return { x: ox + src.x * s, y: oy + src.y * s, width: src.width * s, height: src.height * s }
}

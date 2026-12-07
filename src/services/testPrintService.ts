import type { PrintProfile } from '../types'
import { profilePixels } from '../utils/printProfiles'
import { canvasToBlob } from './compositionService'

/**
 * A calibration sheet for checking crop, scaling and orientation on real paper:
 * inch ruler ticks along each edge, nested borders at 0.1"/0.25" and a centre mark.
 * If the outer border is cut off, the printer is cropping (borderless/overscan);
 * if ruler ticks don't measure 1 inch, scaling is not set to 100%.
 */
export async function makeTestPattern(profile: PrintProfile): Promise<Blob> {
  const { width: W, height: H } = profilePixels(profile)
  const dpi = profile.dpi
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, W, H)

  // Colour bars for a quick colour check.
  const colours = ['#000000', '#808080', '#ff0000', '#00ff00', '#0000ff', '#00ffff', '#ff00ff', '#ffff00']
  const barW = (W * 0.6) / colours.length
  colours.forEach((col, i) => {
    ctx.fillStyle = col
    ctx.fillRect(W * 0.2 + i * barW, H * 0.62, barW, H * 0.08)
  })

  const border = (inset: number, color: string, lw: number) => {
    ctx.strokeStyle = color
    ctx.lineWidth = lw
    ctx.strokeRect(inset + lw / 2, inset + lw / 2, W - 2 * inset - lw, H - 2 * inset - lw)
  }
  border(0, '#e11d48', Math.max(2, dpi * 0.01))
  border(dpi * 0.1, '#0284c7', Math.max(2, dpi * 0.008))
  border(dpi * 0.25, '#16a34a', Math.max(2, dpi * 0.008))

  // Ruler ticks every 0.25"; long tick every inch.
  ctx.strokeStyle = '#000'
  ctx.lineWidth = Math.max(1, dpi / 150)
  for (let x = 0; x <= W; x += dpi / 4) {
    const long = Math.round(x / (dpi / 4)) % 4 === 0
    const len = long ? dpi * 0.2 : dpi * 0.08
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, len)
    ctx.moveTo(x, H)
    ctx.lineTo(x, H - len)
    ctx.stroke()
  }
  for (let y = 0; y <= H; y += dpi / 4) {
    const long = Math.round(y / (dpi / 4)) % 4 === 0
    const len = long ? dpi * 0.2 : dpi * 0.08
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(len, y)
    ctx.moveTo(W, y)
    ctx.lineTo(W - len, y)
    ctx.stroke()
  }

  // Centre cross.
  ctx.beginPath()
  ctx.moveTo(W / 2 - dpi * 0.3, H / 2)
  ctx.lineTo(W / 2 + dpi * 0.3, H / 2)
  ctx.moveTo(W / 2, H / 2 - dpi * 0.3)
  ctx.lineTo(W / 2, H / 2 + dpi * 0.3)
  ctx.stroke()

  // Labels + orientation arrow.
  ctx.fillStyle = '#0f172a'
  ctx.textAlign = 'center'
  const fs = Math.max(14, Math.min(W, H) * 0.045)
  ctx.font = `bold ${fs}px system-ui, sans-serif`
  ctx.fillText('PHOTOBOOTH TEST PRINT', W / 2, H * 0.3)
  ctx.font = `${fs * 0.7}px system-ui, sans-serif`
  ctx.fillText(`${profile.widthIn}×${profile.heightIn} in · ${W}×${H}px @ ${dpi} DPI`, W / 2, H * 0.3 + fs * 1.2)
  ctx.fillText('↑ TOP', W / 2, dpi * 0.55)
  ctx.font = `${fs * 0.5}px system-ui, sans-serif`
  const lines = [
    'Red edge = paper edge · Blue = 0.1 in · Green = 0.25 in',
    'Long ticks should be exactly 1 inch apart',
  ]
  lines.forEach((l, i) => ctx.fillText(l, W / 2, H * 0.8 + i * fs * 0.8))

  const blob = await canvasToBlob(c, 'image/png')
  c.width = c.height = 0
  return blob
}

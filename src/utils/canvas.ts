/**
 * Encode a canvas immediately. canvas.toBlob() is scheduled for browser idle
 * time, which may not come for a long while on a tablet that is busy showing
 * live video — the photo then appears stuck until the screen is touched.
 */
export function encodeCanvas(canvas: HTMLCanvasElement, type: string, quality?: number): Blob {
  const url = canvas.toDataURL(type, quality)
  const comma = url.indexOf(',')
  const mime = /^data:([^;,]+)/.exec(url)?.[1]
  if (!mime?.startsWith('image/') || comma < 0) throw new Error('Could not create the image.')
  const binary = atob(url.slice(comma + 1))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

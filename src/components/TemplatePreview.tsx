import { useEffect, useState } from 'react'
import type { Template } from '../types'
import { canvasToBlob, renderComposition } from '../services/compositionService'
import { profilePixels } from '../utils/printProfiles'

/**
 * Renders the real composition pipeline at reduced resolution, so what the
 * operator sees here is exactly what gets printed (layer order, crop, fit).
 */
const NO_PHOTOS: Record<string, Blob | undefined> = {}

export function TemplatePreview({
  template,
  photos = NO_PHOTOS,
  maxPx = 900,
  showEmptySlots = true,
  debounceMs = 120,
  className = '',
}: {
  template: Template
  photos?: Record<string, Blob | undefined>
  maxPx?: number
  showEmptySlots?: boolean
  debounceMs?: number
  className?: string
}) {
  const [url, setUrl] = useState<string>()
  const [error, setError] = useState<string>()
  const { width, height } = profilePixels(template.profile)

  useEffect(() => {
    let cancelled = false
    let current: string | undefined
    const t = setTimeout(async () => {
      try {
        const scale = Math.min(1, maxPx / Math.max(width, height))
        const canvas = await renderComposition(template, photos, { scale, showEmptySlots })
        const blob = await canvasToBlob(canvas, 'image/jpeg', 0.9)
        canvas.width = canvas.height = 0
        if (cancelled) return
        current = URL.createObjectURL(blob)
        setUrl((old) => {
          if (old) URL.revokeObjectURL(old)
          return current
        })
        setError(undefined)
      } catch (e) {
        if (!cancelled) setError((e as Error).message)
      }
    }, debounceMs)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [template, photos, maxPx, showEmptySlots, width, height, debounceMs])

  useEffect(() => () => setUrl((old) => (old && URL.revokeObjectURL(old), undefined)), [])

  return (
    <div
      className={`relative overflow-hidden bg-slate-200 shadow-inner ${className}`}
      style={{ aspectRatio: `${width} / ${height}` }}
    >
      {url && <img src={url} alt="Template preview" className="absolute inset-0 h-full w-full" draggable={false} />}
      {error && <p className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-red-700">{error}</p>}
    </div>
  )
}

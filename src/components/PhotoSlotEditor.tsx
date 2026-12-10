import { useRef, type PointerEvent as ReactPointerEvent } from 'react'
import type { PhotoSlot, Template } from '../types'
import { clampSlot } from '../utils/geometry'
import { profilePixels } from '../utils/printProfiles'
import { slotShot } from '../utils/shots'
import { TemplatePreview } from './TemplatePreview'

type Handle = 'move' | 'nw' | 'ne' | 'sw' | 'se'

interface DragState {
  handle: Handle
  slotId: string
  startX: number
  startY: number
  start: PhotoSlot
  rect: DOMRect
}

/**
 * Touch-friendly slot editor. The live composition preview sits underneath;
 * slot outlines with large corner handles sit on top. All geometry is stored
 * normalized (0–1) so it is independent of DPI.
 */
export function PhotoSlotEditor({
  template,
  samplePhotos,
  selectedId,
  onSelect,
  onChange,
}: {
  template: Template
  samplePhotos?: Record<string, Blob | undefined>
  selectedId?: string
  onSelect: (id: string | undefined) => void
  onChange: (slots: PhotoSlot[]) => void
}) {
  const boxRef = useRef<HTMLDivElement>(null)
  const drag = useRef<DragState | null>(null)
  const { width, height } = profilePixels(template.profile)

  const begin = (e: ReactPointerEvent, slot: PhotoSlot, handle: Handle) => {
    e.stopPropagation()
    e.preventDefault()
    onSelect(slot.id)
    const rect = boxRef.current!.getBoundingClientRect()
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    drag.current = { handle, slotId: slot.id, startX: e.clientX, startY: e.clientY, start: slot, rect }
  }

  const move = (e: ReactPointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = (e.clientX - d.startX) / d.rect.width
    const dy = (e.clientY - d.startY) / d.rect.height
    const s = d.start
    let next: PhotoSlot = s
    switch (d.handle) {
      case 'move':
        next = { ...s, x: s.x + dx, y: s.y + dy }
        break
      case 'se':
        next = { ...s, width: s.width + dx, height: s.height + dy }
        break
      case 'sw':
        next = { ...s, x: s.x + Math.min(dx, s.width - 0.02), width: s.width - dx, height: s.height + dy }
        break
      case 'ne':
        next = { ...s, y: s.y + Math.min(dy, s.height - 0.02), width: s.width + dx, height: s.height - dy }
        break
      case 'nw':
        next = {
          ...s,
          x: s.x + Math.min(dx, s.width - 0.02),
          y: s.y + Math.min(dy, s.height - 0.02),
          width: s.width - dx,
          height: s.height - dy,
        }
        break
    }
    // Clamp while respecting the edge being dragged.
    if (d.handle !== 'move') {
      next.x = Math.max(0, next.x)
      next.y = Math.max(0, next.y)
      next.width = Math.min(next.width, 1 - next.x)
      next.height = Math.min(next.height, 1 - next.y)
    }
    const clamped = clampSlot(next)
    onChange(template.slots.map((x) => (x.id === d.slotId ? clamped : x)))
  }

  const end = () => {
    drag.current = null
  }

  const ordered = template.slots.map((s) => ({ s, n: slotShot(template, s) + 1 }))

  return (
    <div
      ref={boxRef}
      className="relative mx-auto w-full touch-none select-none"
      style={{ aspectRatio: `${width} / ${height}`, maxHeight: '70dvh', maxWidth: `calc(70dvh * ${width / height})` }}
      onPointerDown={() => onSelect(undefined)}
    >
      <TemplatePreview template={template} photos={samplePhotos} className="absolute inset-0 h-full w-full" />
      {ordered.map(({ s, n }) => {
        const selected = s.id === selectedId
        return (
          <div
            key={s.id}
            className={`absolute ${selected ? 'z-10 outline-3 outline-rose-500' : 'outline-2 outline-dashed outline-white/90'}`}
            style={{
              left: `${s.x * 100}%`,
              top: `${s.y * 100}%`,
              width: `${s.width * 100}%`,
              height: `${s.height * 100}%`,
              transform: s.rotation ? `rotate(${s.rotation}deg)` : undefined,
              boxShadow: selected ? '0 0 0 9999px rgba(15,23,42,0.25)' : '0 0 0 1px rgba(15,23,42,0.6)',
            }}
            onPointerDown={(e) => begin(e, s, 'move')}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
          >
            <span className="absolute top-1 left-1 rounded-md bg-slate-900/80 px-2 py-0.5 text-xs font-bold text-white">
              {n}
            </span>
            {selected &&
              (['nw', 'ne', 'sw', 'se'] as const).map((h) => (
                <span
                  key={h}
                  className="absolute h-11 w-11 -translate-x-1/2 -translate-y-1/2 p-2.5"
                  style={{ left: h.endsWith('w') ? '0%' : '100%', top: h.startsWith('n') ? '0%' : '100%' }}
                  onPointerDown={(e) => begin(e, s, h)}
                  onPointerMove={move}
                  onPointerUp={end}
                  onPointerCancel={end}
                >
                  <span className="block h-full w-full rounded-full border-2 border-white bg-rose-600 shadow" />
                </span>
              ))}
          </div>
        )
      })}
    </div>
  )
}

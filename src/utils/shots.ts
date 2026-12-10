import type { PhotoSlot, Template } from '../types'

/** Which capture (0-based) a slot shows. Defaults to the slot's position, so old templates keep working. */
export function slotShot(template: Pick<Template, 'slots'>, slot: PhotoSlot): number {
  return slot.photoIndex ?? template.slots.indexOf(slot)
}

/** Number of photos a guest takes: several slots may repeat the same shot (e.g. two strips on one sheet). */
export function shotCount(template: Pick<Template, 'slots'>): number {
  if (!template.slots.length) return 0
  return Math.max(...template.slots.map((s) => slotShot(template, s))) + 1
}

/** Map captured shots (by capture order) onto every slot that shows them. */
export function mapShotsToSlots<T>(template: Pick<Template, 'slots'>, shots: (T | undefined)[]): Record<string, T> {
  const out: Record<string, T> = {}
  for (const slot of template.slots) {
    const shot = shots[slotShot(template, slot)]
    if (shot !== undefined) out[slot.id] = shot
  }
  return out
}

/**
 * Group slots into side-by-side columns (strips). If there are at least two
 * columns with the same number of slots, number each column's slots top to
 * bottom so every strip repeats the same photos. Returns null when the layout
 * doesn't look like repeated strips.
 */
export function repeatAcrossStrips(slots: PhotoSlot[]): PhotoSlot[] | null {
  if (slots.length < 2) return null
  const sorted = [...slots].sort((a, b) => a.x + a.width / 2 - (b.x + b.width / 2))
  const columns: PhotoSlot[][] = []
  for (const s of sorted) {
    const cx = s.x + s.width / 2
    const col = columns.find((c) => {
      const ref = c[0]
      return Math.abs(ref.x + ref.width / 2 - cx) < Math.max(ref.width, s.width) / 2
    })
    if (col) col.push(s)
    else columns.push([s])
  }
  if (columns.length < 2) return null
  const perColumn = columns[0].length
  if (!columns.every((c) => c.length === perColumn)) return null
  const out: PhotoSlot[] = []
  columns.forEach((col) =>
    col.sort((a, b) => a.y - b.y).forEach((s, row) => out.push({ ...s, photoIndex: row })),
  )
  return out.map((s, i) => ({ ...s, zIndex: i }))
}

/** Give every slot its own photo again (1, 2, 3 … in slot order). */
export function uniquePhotos(slots: PhotoSlot[]): PhotoSlot[] {
  return slots.map(({ photoIndex: _drop, ...s }) => s)
}

/**
 * Renumber shots so they run 0..k-1 with no gaps (after deleting or editing
 * slots). Templates that never set photoIndex are left untouched.
 */
export function compactShots(slots: PhotoSlot[]): PhotoSlot[] {
  if (!slots.some((s) => s.photoIndex !== undefined)) return slots
  const t = { slots }
  const used = [...new Set(slots.map((s) => slotShot(t, s)))].sort((a, b) => a - b)
  return slots.map((s) => ({ ...s, photoIndex: used.indexOf(slotShot(t, s)) }))
}

import { describe, expect, it } from 'vitest'
import { keyOutPixels } from '../src/services/imageImportService'
import { compactShots, mapShotsToSlots, repeatAcrossStrips, shotCount, uniquePhotos } from '../src/utils/shots'
import { gridLayout, makeSlot } from '../src/utils/slotLayouts'

// Two 2×6 strips side by side on a 4×6 sheet, 3 photos each, in detection (reading) order.
function twoStrips() {
  const rows = [0.05, 0.35, 0.65]
  return rows.flatMap((y) => [
    makeSlot({ x: 0.05, y, width: 0.4, height: 0.28 }),
    makeSlot({ x: 0.55, y, width: 0.4, height: 0.28 }),
  ])
}

describe('repeated strips', () => {
  it('detects two matching strips and repeats 3 photos', () => {
    const paired = repeatAcrossStrips(twoStrips())!
    expect(paired).not.toBeNull()
    expect(shotCount({ slots: paired })).toBe(3)
    const left = paired.filter((s) => s.x < 0.5).map((s) => s.photoIndex)
    const right = paired.filter((s) => s.x > 0.5).map((s) => s.photoIndex)
    expect(left).toEqual([0, 1, 2])
    expect(right).toEqual([0, 1, 2])
  })

  it('maps each captured shot onto every spot that shows it', () => {
    const paired = repeatAcrossStrips(twoStrips())!
    const map = mapShotsToSlots({ slots: paired }, ['A', 'B', 'C'])
    expect(Object.keys(map)).toHaveLength(6)
    const top = paired.filter((s) => s.photoIndex === 0).map((s) => map[s.id])
    expect(top).toEqual(['A', 'A'])
  })

  it('returns null for a single strip', () => {
    expect(repeatAcrossStrips(gridLayout(1, 3, 2, 6))).toBeNull()
  })

  it('old templates without photoIndex keep one photo per slot', () => {
    const slots = gridLayout(2, 2, 4, 6)
    expect(shotCount({ slots })).toBe(4)
  })

  it('uniquePhotos and compactShots renumber cleanly', () => {
    const paired = repeatAcrossStrips(twoStrips())!
    expect(shotCount({ slots: uniquePhotos(paired) })).toBe(6)
    const gappy = paired.filter((s) => s.photoIndex !== 1) // delete photo 2 everywhere
    expect(compactShots(gappy).map((s) => s.photoIndex).sort()).toEqual([0, 0, 1, 1])
  })
})

describe('keyOutPixels', () => {
  const green = { r: 0, g: 255, b: 0 }
  it('makes the key colour transparent and leaves other colours alone', () => {
    const px = new Uint8ClampedArray([0, 255, 0, 255, 200, 30, 30, 255])
    expect(keyOutPixels(px, green, 60, 60)).toBe(1)
    expect(px[3]).toBe(0)
    expect([...px.slice(4)]).toEqual([200, 30, 30, 255])
  })
  it('un-mixes green from anti-aliased edge pixels', () => {
    // 50% red sticker edge over green: (128, 128, 0)
    const px = new Uint8ClampedArray([128, 128, 0, 255])
    keyOutPixels(px, green, 60, 200)
    expect(px[3]).toBeGreaterThan(0)
    expect(px[3]).toBeLessThan(255)
    expect(px[1]).toBeLessThan(128) // green spill reduced
  })
})

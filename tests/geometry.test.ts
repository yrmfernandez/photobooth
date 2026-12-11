import { describe, expect, it } from 'vitest'
import { clampSlot, findTransparentRegions, fitImage } from '../src/utils/geometry'
import { gridLayout } from '../src/utils/slotLayouts'

describe('fitImage', () => {
  const box = { x: 10, y: 20, width: 200, height: 100 } // 2:1 box

  it('cover crops a 4:3 photo without stretching', () => {
    const { src, dst } = fitImage(400, 300, box, 'cover')
    expect(dst).toEqual(box)
    expect(src.width / src.height).toBeCloseTo(2)
    expect(src.width).toBe(400)
    expect(src.y).toBeCloseTo((300 - 200) / 2) // centred vertically
  })

  it('cover respects the focal point', () => {
    expect(fitImage(400, 300, box, 'cover', 0.5, 0).src.y).toBe(0)
    expect(fitImage(400, 300, box, 'cover', 0.5, 1).src.y).toBeCloseTo(100)
  })

  it('contain fits the whole photo and preserves aspect', () => {
    const { src, dst } = fitImage(400, 300, box, 'contain')
    expect(src).toEqual({ x: 0, y: 0, width: 400, height: 300 })
    expect(dst.height).toBe(100)
    expect(dst.width / dst.height).toBeCloseTo(4 / 3)
    expect(dst.x).toBeCloseTo(10 + (200 - 133.333) / 2, 2)
  })
})

describe('clampSlot', () => {
  it('keeps slots inside the canvas', () => {
    const s = clampSlot({ x: 0.9, y: -0.2, width: 0.5, height: 0.3 })
    expect(s.x + s.width).toBeLessThanOrEqual(1)
    expect(s.y).toBe(0)
  })
  it('enforces a minimum size', () => {
    expect(clampSlot({ x: 0, y: 0, width: 0, height: 0 }).width).toBeGreaterThan(0)
  })
})

describe('gridLayout', () => {
  it('creates non-overlapping slots inside the canvas', () => {
    const slots = gridLayout(1, 3, 2, 6, { footerIn: 0.9 })
    expect(slots).toHaveLength(3)
    for (const s of slots) {
      expect(s.x).toBeGreaterThanOrEqual(0)
      expect(s.y + s.height).toBeLessThanOrEqual(1)
    }
    expect(slots[0].y + slots[0].height).toBeLessThan(slots[1].y)
  })
})

describe('findTransparentRegions', () => {
  it('finds two transparent openings in an opaque frame', () => {
    const w = 20
    const h = 10
    const alpha = new Uint8Array(w * h).fill(255)
    const hole = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) alpha[y * w + x] = 0
    }
    hole(2, 2, 8, 8)
    hole(12, 2, 18, 8)
    const regions = findTransparentRegions(alpha, w, h)
    expect(regions).toHaveLength(2)
    expect(regions[0]).toEqual({ x: 0.1, y: 0.2, width: 0.3, height: 0.6 })
    expect(regions[1].x).toBeCloseTo(0.6)
  })

  it('ignores specks below the minimum area', () => {
    const alpha = new Uint8Array(100).fill(255)
    alpha[55] = 0
    expect(findTransparentRegions(alpha, 10, 10, { minAreaRatio: 0.05 })).toHaveLength(0)
  })
})

import { cropGuideRect } from '../src/utils/geometry'

describe('cropGuideRect', () => {
  it('shows a wide strip spot as a centred band of a 4:3 camera frame', () => {
    // 1600×1200 camera shown in a 1600×1000 view → scaled to 1333×1000, centred
    const r = cropGuideRect(1600, 1200, 1600, 1000, 2)!
    expect(r.width).toBeCloseTo(1333.33, 1)
    expect(r.height).toBeCloseTo(666.67, 1)
    expect(r.x).toBeCloseTo((1600 - 1333.33) / 2, 1)
    expect(r.y).toBeCloseTo(1000 / 2 - 666.67 / 2, 1)
  })
  it('a tall spot uses full height and follows the crop focal point', () => {
    const r = cropGuideRect(1600, 1200, 1600, 1200, 0.5, 0, 0.5)!
    expect(r.height).toBeCloseTo(1200)
    expect(r.width).toBeCloseTo(600)
    expect(r.x).toBeCloseTo(0)
  })
})

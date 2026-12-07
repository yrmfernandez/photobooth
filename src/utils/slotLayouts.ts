import type { PhotoSlot } from '../types'
import type { Rect } from './geometry'
import { uid } from './misc'

export function makeSlot(rect: Rect, zIndex = 0): PhotoSlot {
  return {
    id: `slot_${uid().slice(0, 8)}`,
    ...rect,
    rotation: 0,
    fitMode: 'cover',
    cropX: 0.5,
    cropY: 0.5,
    zIndex,
  }
}

/**
 * Generate a grid of slots with margins expressed in physical inches so the
 * gaps look the same on any paper size. `footerIn` reserves space at the bottom
 * (e.g. for a logo or event name printed on the design).
 */
export function gridLayout(
  cols: number,
  rows: number,
  widthIn: number,
  heightIn: number,
  { marginIn = 0.15, gapIn = 0.1, footerIn = 0 } = {},
): PhotoSlot[] {
  const mx = marginIn / widthIn
  const my = marginIn / heightIn
  const gx = gapIn / widthIn
  const gy = gapIn / heightIn
  const footer = footerIn / heightIn
  const cellW = (1 - 2 * mx - gx * (cols - 1)) / cols
  const cellH = (1 - 2 * my - footer - gy * (rows - 1)) / rows
  const out: PhotoSlot[] = []
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      out.push(makeSlot({ x: mx + c * (cellW + gx), y: my + r * (cellH + gy), width: cellW, height: cellH }, out.length))
    }
  }
  return out
}

export interface LayoutPreset {
  key: string
  label: string
  build: (widthIn: number, heightIn: number) => PhotoSlot[]
}

export const LAYOUT_PRESETS: LayoutPreset[] = [
  { key: 'single', label: '1 photo', build: (w, h) => gridLayout(1, 1, w, h, { footerIn: h > w ? 1 : 0.6 }) },
  {
    key: 'strip3',
    label: '3 stacked',
    build: (w, h) => (h >= w ? gridLayout(1, 3, w, h, { footerIn: h * 0.15 }) : gridLayout(3, 1, w, h, { footerIn: 0.8 })),
  },
  {
    key: 'strip4',
    label: '4 stacked',
    build: (w, h) => (h >= w ? gridLayout(1, 4, w, h, { footerIn: h * 0.12 }) : gridLayout(4, 1, w, h, { footerIn: 0.8 })),
  },
  { key: 'grid4', label: '2×2 grid', build: (w, h) => gridLayout(2, 2, w, h, { footerIn: 0.6 }) },
  {
    key: 'grid6',
    label: '6 photos',
    build: (w, h) => (h >= w ? gridLayout(2, 3, w, h, { footerIn: 0.6 }) : gridLayout(3, 2, w, h, { footerIn: 0.5 })),
  },
]

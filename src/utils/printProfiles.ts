import type { PrintProfile, Units } from '../types'

export const DEFAULT_DPI = 300

export const PRESET_PROFILES: PrintProfile[] = [
  { key: '4r-landscape', name: '4R landscape (6×4 in)', widthIn: 6, heightIn: 4, dpi: DEFAULT_DPI },
  { key: '4r-portrait', name: '4R portrait (4×6 in)', widthIn: 4, heightIn: 6, dpi: DEFAULT_DPI },
  { key: 'strip-2x6', name: '2×6 strip', widthIn: 2, heightIn: 6, dpi: DEFAULT_DPI },
  { key: '5r-landscape', name: '5R landscape (7×5 in)', widthIn: 7, heightIn: 5, dpi: DEFAULT_DPI },
  { key: '5r-portrait', name: '5R portrait (5×7 in)', widthIn: 5, heightIn: 7, dpi: DEFAULT_DPI },
]

export function getPreset(key: string): PrintProfile | undefined {
  return PRESET_PROFILES.find((p) => p.key === key)
}

export function toInches(value: number, units: Units): number {
  return units === 'mm' ? value / 25.4 : value
}

export function fromInches(value: number, units: Units): number {
  return units === 'mm' ? value * 25.4 : value
}

/** pixel = inches × DPI, rounded to the nearest whole pixel. */
export function profilePixels(p: Pick<PrintProfile, 'widthIn' | 'heightIn' | 'dpi'>): {
  width: number
  height: number
} {
  return { width: Math.round(p.widthIn * p.dpi), height: Math.round(p.heightIn * p.dpi) }
}

export function isStrip(p: PrintProfile): boolean {
  return Math.abs(p.widthIn - 2) < 0.01 && Math.abs(p.heightIn - 6) < 0.01
}

export function formatProfile(p: PrintProfile): string {
  const { width, height } = profilePixels(p)
  return `${trim(p.widthIn)}×${trim(p.heightIn)} in · ${width}×${height}px @ ${p.dpi} DPI`
}

function trim(n: number): string {
  return Number(n.toFixed(2)).toString()
}

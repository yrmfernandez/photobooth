import type { AppSettings, PrintProfile, Units } from '../types'

export const DEFAULT_DPI = 300

export const PRESET_PROFILES: PrintProfile[] = [
  { key: '4r-landscape', name: '4R landscape (6×4 in)', widthIn: 6, heightIn: 4, dpi: DEFAULT_DPI },
  { key: '4r-portrait', name: '4R portrait (4×6 in)', widthIn: 4, heightIn: 6, dpi: DEFAULT_DPI },
  { key: 'strip-2x6', name: '2×6 strip', widthIn: 2, heightIn: 6, dpi: DEFAULT_DPI },
  { key: '5r-landscape', name: '5R landscape (7×5 in)', widthIn: 7, heightIn: 5, dpi: DEFAULT_DPI },
  { key: '5r-portrait', name: '5R portrait (5×7 in)', widthIn: 5, heightIn: 7, dpi: DEFAULT_DPI },
  { key: '3r-landscape', name: '3R landscape (5×3.5 in)', widthIn: 5, heightIn: 3.5, dpi: DEFAULT_DPI },
  { key: '3r-portrait', name: '3R portrait (3.5×5 in)', widthIn: 3.5, heightIn: 5, dpi: DEFAULT_DPI },
  { key: '6r-landscape', name: '6R landscape (8×6 in)', widthIn: 8, heightIn: 6, dpi: DEFAULT_DPI },
  { key: '6r-portrait', name: '6R portrait (6×8 in)', widthIn: 6, heightIn: 8, dpi: DEFAULT_DPI },
  { key: '8r-landscape', name: '8R landscape (10×8 in)', widthIn: 10, heightIn: 8, dpi: DEFAULT_DPI },
  { key: '8r-portrait', name: '8R portrait (8×10 in)', widthIn: 8, heightIn: 10, dpi: DEFAULT_DPI },
  { key: 'a6-portrait', name: 'A6 portrait (105×148 mm)', widthIn: 105 / 25.4, heightIn: 148 / 25.4, dpi: DEFAULT_DPI },
  { key: 'a5-portrait', name: 'A5 portrait (148×210 mm)', widthIn: 148 / 25.4, heightIn: 210 / 25.4, dpi: DEFAULT_DPI },
  { key: 'a4-portrait', name: 'A4 portrait (210×297 mm)', widthIn: 210 / 25.4, heightIn: 297 / 25.4, dpi: DEFAULT_DPI },
  { key: 'square-4', name: 'Square (4×4 in)', widthIn: 4, heightIn: 4, dpi: DEFAULT_DPI },
]

export interface SizeIn {
  widthIn: number
  heightIn: number
}

/** Paper that can be loaded in the printer, in portrait; it is turned to match the photo when printing. */
export const PAPER_SIZES: (SizeIn & { key: string; name: string })[] = [
  { key: '4r', name: '4R (4×6 in)', widthIn: 4, heightIn: 6 },
  { key: '3r', name: '3R (3.5×5 in)', widthIn: 3.5, heightIn: 5 },
  { key: '5r', name: '5R (5×7 in)', widthIn: 5, heightIn: 7 },
  { key: '6r', name: '6R (6×8 in)', widthIn: 6, heightIn: 8 },
  { key: '8r', name: '8R (8×10 in)', widthIn: 8, heightIn: 10 },
  { key: '2x6', name: '2×6 in strip', widthIn: 2, heightIn: 6 },
  { key: 'a6', name: 'A6 (105×148 mm)', widthIn: 105 / 25.4, heightIn: 148 / 25.4 },
  { key: 'a5', name: 'A5 (148×210 mm)', widthIn: 148 / 25.4, heightIn: 210 / 25.4 },
  { key: 'a4', name: 'A4 (210×297 mm)', widthIn: 210 / 25.4, heightIn: 297 / 25.4 },
  { key: 'letter', name: 'Letter (8.5×11 in)', widthIn: 8.5, heightIn: 11 },
]

/** The sheet to request for a photo, turned to the photo's orientation; null = chosen in the print dialog. */
export function resolvePaper(
  settings: Pick<AppSettings, 'paperSize' | 'customPaperWidthMm' | 'customPaperHeightMm'>,
  photo: SizeIn,
): SizeIn | null {
  if (settings.paperSize === 'design') return { widthIn: photo.widthIn, heightIn: photo.heightIn }
  const paper =
    settings.paperSize === 'custom'
      ? { widthIn: settings.customPaperWidthMm / 25.4, heightIn: settings.customPaperHeightMm / 25.4 }
      : PAPER_SIZES.find((p) => p.key === settings.paperSize)
  if (!paper) return null
  const short = Math.min(paper.widthIn, paper.heightIn)
  const long = Math.max(paper.widthIn, paper.heightIn)
  return photo.widthIn > photo.heightIn ? { widthIn: long, heightIn: short } : { widthIn: short, heightIn: long }
}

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

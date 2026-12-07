import { describe, expect, it } from 'vitest'
import { getPreset, isStrip, profilePixels, toInches } from '../src/utils/printProfiles'

describe('print profiles (acceptance: 300-DPI pixel sizes)', () => {
  it.each([
    ['4r-landscape', 1800, 1200],
    ['4r-portrait', 1200, 1800],
    ['strip-2x6', 600, 1800],
  ])('%s renders at %i×%i', (key, w, h) => {
    expect(profilePixels(getPreset(key)!)).toEqual({ width: w, height: h })
  })

  it('custom inches × DPI', () => {
    expect(profilePixels({ widthIn: 5, heightIn: 7, dpi: 350 })).toEqual({ width: 1750, height: 2450 })
  })

  it('converts millimetres to inches before calculating pixels', () => {
    const widthIn = toInches(101.6, 'mm')
    const heightIn = toInches(152.4, 'mm')
    expect(profilePixels({ widthIn, heightIn, dpi: 300 })).toEqual({ width: 1200, height: 1800 })
  })

  it('detects 2×6 strips', () => {
    expect(isStrip(getPreset('strip-2x6')!)).toBe(true)
    expect(isStrip(getPreset('4r-portrait')!)).toBe(false)
  })
})

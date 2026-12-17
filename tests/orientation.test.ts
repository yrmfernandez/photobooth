import { describe, expect, it } from 'vitest'
import { focalBeforeTurn, photoTurn, uprightScreenAngle } from '../src/utils/orientation'

describe('orientation', () => {
  it('reads how the tablet stands from gravity', () => {
    expect(uprightScreenAngle(0, 9.8)).toBe(0)
    expect(uprightScreenAngle(9.8, 0)).toBe(90)
    expect(uprightScreenAngle(-9.8, 0.5)).toBe(270)
    expect(uprightScreenAngle(0, -9.8)).toBe(180)
  })
  it('ignores a flat or diagonal tablet', () => {
    expect(uprightScreenAngle(0.5, 1)).toBeNull()
    expect(uprightScreenAngle(6.9, 6.9)).toBeNull()
  })
  it('turns photos only when the screen disagrees with the tablet', () => {
    expect(photoTurn(90, 90, false)).toBe(0)
    expect(photoTurn(90, 0, false)).toBe(90)
    expect(photoTurn(90, 0, true)).toBe(270)
    expect(photoTurn(0, 90, false)).toBe(270)
  })
  it('maps the crop focal point back to the displayed image', () => {
    expect(focalBeforeTurn(0.2, 0.3, 90)).toEqual({ x: 0.7, y: 0.2 })
    expect(focalBeforeTurn(0.5, 0.5, 270)).toEqual({ x: 0.5, y: 0.5 })
  })
})

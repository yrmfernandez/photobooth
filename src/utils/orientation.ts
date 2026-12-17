export type Turn = 0 | 90 | 180 | 270

export const normalizeTurn = (deg: number): Turn => ((((Math.round(deg / 90) * 90) % 360) + 360) % 360) as Turn

/**
 * The screen angle that would make the app upright, from gravity along the
 * device's own x/y axes. Null when the tablet lies flat or is held diagonally.
 */
export function uprightScreenAngle(x: number, y: number): Turn | null {
  if (Math.hypot(x, y) < 5) return null
  const deg = (Math.atan2(x, y) * 180) / Math.PI
  const nearest = Math.round(deg / 90) * 90
  return Math.abs(deg - nearest) > 30 ? null : normalizeTurn(nearest)
}

/**
 * Anticlockwise turn that makes the displayed camera image upright when the
 * app is drawn at screenAngle but the tablet stands at uprightAngle. An
 * unmirrored front camera turns the opposite way.
 */
export function photoTurn(uprightAngle: Turn, screenAngle: number, unmirroredFront: boolean): Turn {
  const delta = uprightAngle - screenAngle
  return normalizeTurn(unmirroredFront ? -delta : delta)
}

/** Map a crop focal point of the turned photo back onto the image as displayed. */
export function focalBeforeTurn(x: number, y: number, turn: Turn): { x: number; y: number } {
  if (turn === 90) return { x: 1 - y, y: x }
  if (turn === 180) return { x: 1 - x, y: 1 - y }
  if (turn === 270) return { x: y, y: 1 - x }
  return { x, y }
}

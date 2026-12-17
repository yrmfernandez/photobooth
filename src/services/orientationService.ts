import type { AppSettings } from '../types'
import { uprightScreenAngle, type Turn } from '../utils/orientation'

type Direction = 'landscape' | 'portrait'
type Lockable = ScreenOrientation & { lock?: (o: string) => Promise<void> }

const screenAngle = () => screen.orientation?.angle ?? 0

/**
 * Keeps the app upright while the booth is open, even if the tablet's own
 * rotation is locked, and reports how the tablet stands so photos can still be
 * corrected when the browser refuses to turn the screen.
 */
export function watchOrientation(getPreference: () => AppSettings['screenDirection']) {
  let upright: Turn | null = null
  let candidate: Turn | null = null
  let since = 0
  let requested: Direction | null = null

  const lock = (direction: Direction | null) => {
    const o = screen.orientation as Lockable | undefined
    if (!direction || !o?.lock) return
    requested = direction
    o.lock(direction).catch(() => {
      requested = null // Not allowed until fullscreen; start() tries again.
    })
  }

  const wanted = (): Direction | null => {
    const preference = getPreference()
    if (preference !== 'auto') return preference
    if (upright === null || !screen.orientation) return null
    const isLandscape = screen.orientation.type.startsWith('landscape')
    const sameAxis = (upright - screenAngle()) % 180 === 0
    return isLandscape === sameAxis ? 'landscape' : 'portrait'
  }

  const apply = () => {
    const direction = wanted()
    if (direction && !screen.orientation?.type.startsWith(direction)) lock(direction)
  }

  const onMotion = (e: DeviceMotionEvent) => {
    const g = e.accelerationIncludingGravity
    if (g?.x == null || g.y == null) return
    const angle = uprightScreenAngle(g.x, g.y)
    if (angle === null) return
    if (angle !== candidate) {
      candidate = angle
      since = e.timeStamp
    }
    if (angle === upright || (upright !== null && e.timeStamp - since < 600)) return
    upright = angle
    requested = null
    apply()
  }
  // Apple devices report gravity with the opposite sign and rotate by themselves.
  const useSensor = !navigator.vendor?.startsWith('Apple')
  if (useSensor) window.addEventListener('devicemotion', onMotion)
  apply()

  return {
    /** Call again after entering fullscreen, where turning the screen is allowed. */
    retry: () => {
      requested = null
      apply()
    },
    /** How the tablet stands, or null if unknown. */
    uprightAngle: () => upright,
    screenAngle,
    stop: () => {
      window.removeEventListener('devicemotion', onMotion)
      if (requested || getPreference() !== 'auto') {
        try {
          screen.orientation?.unlock?.()
        } catch {
          /* not locked */
        }
      }
    },
  }
}

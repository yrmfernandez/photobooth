import { encodeCanvas } from '../utils/canvas'
import type { Turn } from '../utils/orientation'

/** Longest side of a saved photo: ample for print spots, and quick to process on a tablet. */
const MAX_PHOTO_SIDE = 2560

export interface CameraInfo {
  deviceId: string
  label: string
}

export class CameraError extends Error {}

export function cameraSupported(): boolean {
  return !!navigator.mediaDevices?.getUserMedia
}

export async function listCameras(): Promise<CameraInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return []
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices
    .filter((d) => d.kind === 'videoinput')
    .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }))
}

/** Request a print-quality resolution that a tablet can still preview smoothly from the chosen (or front) camera. */
export async function startCamera(deviceId?: string): Promise<MediaStream> {
  if (!window.isSecureContext) {
    throw new CameraError('The camera only works when the app is opened over HTTPS (or from the installed app).')
  }
  if (!cameraSupported()) {
    throw new CameraError('This browser does not support camera access. Please use an up-to-date Chrome-based browser.')
  }
  const video: MediaTrackConstraints = {
    width: { ideal: 2560 },
    height: { ideal: 1920 },
    ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' }),
  }
  try {
    return await navigator.mediaDevices.getUserMedia({ video, audio: false })
  } catch (err) {
    const name = (err as DOMException)?.name
    if (name === 'OverconstrainedError' && deviceId) {
      // The saved camera is gone — fall back to any camera.
      return startCamera(undefined)
    }
    throw new CameraError(describeCameraError(name))
  }
}

export function describeCameraError(name?: string): string {
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera permission was denied. Open the browser/site settings, allow Camera for this app, then tap Retry.'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera was found. Check that the tablet camera is available, then tap Retry.'
    case 'NotReadableError':
    case 'AbortError':
      return 'The camera is busy or blocked. Close other apps that may be using the camera, then tap Retry.'
    default:
      return 'The camera could not be started. Tap Retry, or restart the app.'
  }
}

export function stopStream(stream: MediaStream | null | undefined) {
  stream?.getTracks().forEach((t) => t.stop())
}

/** Grab the current video frame, mirrored as shown on screen and then turned upright. */
export function captureFrame(
  video: HTMLVideoElement,
  mirror: boolean,
  turn: Turn = 0,
): { blob: Blob; width: number; height: number } {
  if (!video.videoWidth || !video.videoHeight) throw new CameraError('The camera is not ready yet. Please try again.')
  const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(video.videoWidth, video.videoHeight))
  const w = Math.round(video.videoWidth * scale)
  const h = Math.round(video.videoHeight * scale)
  const sideways = turn % 180 !== 0
  const width = sideways ? h : w
  const height = sideways ? w : h
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.translate(width / 2, height / 2)
  ctx.rotate((-turn * Math.PI) / 180)
  if (mirror) ctx.scale(-1, 1)
  ctx.drawImage(video, -w / 2, -h / 2, w, h)
  const blob = encodeCanvas(canvas, 'image/jpeg', 0.95)
  canvas.width = canvas.height = 0
  return { blob, width, height }
}

/**
 * Resolve true once the video delivers a new frame. Browsers can pause the
 * preview (power saving, print dialog, app switch), which would otherwise
 * freeze it until someone touches the screen.
 */
export async function waitForFreshFrame(video: HTMLVideoElement, timeoutMs: number): Promise<boolean> {
  if (video.paused) video.play().catch(() => undefined)
  return new Promise((resolve) => {
    const startTime = video.currentTime
    let done = false
    const finish = (ok: boolean) => {
      if (done) return
      done = true
      clearInterval(poll)
      clearTimeout(timer)
      resolve(ok)
    }
    const timer = setTimeout(() => finish(false), timeoutMs)
    const poll = setInterval(() => {
      if (video.videoWidth && !video.paused && video.currentTime !== startTime) finish(true)
    }, 50)
    video.requestVideoFrameCallback?.(() => finish(video.videoWidth > 0))
  })
}

/** Switch the camera's own light on or off. Does nothing on cameras without one (most front cameras). */
export async function setTorch(stream: MediaStream | null, on: boolean): Promise<void> {
  const track = stream?.getVideoTracks()[0]
  const capabilities = track?.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined
  if (!track || !capabilities?.torch) return
  await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }).catch(() => undefined)
}

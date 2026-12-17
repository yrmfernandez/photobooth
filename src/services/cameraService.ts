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

/** Request the highest practical resolution from the chosen (or front) camera. */
export async function startCamera(deviceId?: string): Promise<MediaStream> {
  if (!window.isSecureContext) {
    throw new CameraError('The camera only works when the app is opened over HTTPS (or from the installed app).')
  }
  if (!cameraSupported()) {
    throw new CameraError('This browser does not support camera access. Please use an up-to-date Chrome-based browser.')
  }
  const video: MediaTrackConstraints = {
    width: { ideal: 4096 },
    height: { ideal: 4096 },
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

/** Grab the current video frame at full sensor resolution. */
export async function captureFrame(
  video: HTMLVideoElement,
  mirror: boolean,
): Promise<{ blob: Blob; width: number; height: number }> {
  const width = video.videoWidth
  const height = video.videoHeight
  if (!width || !height) throw new CameraError('The camera is not ready yet. Please try again.')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  if (mirror) {
    ctx.translate(width, 0)
    ctx.scale(-1, 1)
  }
  ctx.drawImage(video, 0, 0, width, height)
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new CameraError('Could not save the photo.'))), 'image/jpeg', 0.95),
  )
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

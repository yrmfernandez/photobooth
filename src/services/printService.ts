import { db } from '../db/database'
import type { AppSettings, PrintFit, PrintMode, PrintProfile } from '../types'
import { uid } from '../utils/misc'
import type { SizeIn } from '../utils/printProfiles'
import { printOnStation } from './stationService'

export interface PrintRequest {
  outputId: string
  sessionId: string
  blob: Blob
  photo: SizeIn
  paper: SizeIn | null
  fit: PrintFit
  copies: number
  mode: PrintMode
  station: Pick<AppSettings, 'stationAddress' | 'stationCode'>
  printerName?: string
  fileName: string
}

export function canShareFiles(blob?: Blob): boolean {
  if (!navigator.share || !navigator.canShare) return false
  const probe = new File([blob ?? new Blob([''], { type: 'image/jpeg' })], 'photo.jpg', { type: 'image/jpeg' })
  try {
    return navigator.canShare({ files: [probe] })
  } catch {
    return false
  }
}

export interface PrintLayout {
  /** Physical size of the photo. */
  photo: SizeIn
  /** Sheet to request, or null to leave the paper choice to the print dialog. */
  paper: SizeIn | null
  fit: PrintFit
  copies: number
}

/**
 * The printable document. If the sheet turns out to have the other orientation
 * than the photo (dialog or driver setting), the photo is rotated 90° so it
 * still uses the whole sheet instead of shrinking sideways.
 */
export function buildPrintHtml(url: string, { photo, paper, fit, copies }: PrintLayout): string {
  const landscape = photo.widthIn > photo.heightIn
  const square = Math.abs(photo.widthIn - photo.heightIn) < 0.01
  // Only name a paper size when one was chosen: a fixed size makes Chrome drop choices from its dialog.
  const size = paper ? `${paper.widthIn}in ${paper.heightIn}in` : square ? 'auto' : landscape ? 'landscape' : 'portrait'
  const border = fit === 'margin' ? 6 : 0 // 3 mm on each side
  const upright =
    fit === 'actual'
      ? [`${photo.widthIn}in`, `${photo.heightIn}in`]
      : [`calc(100vw - ${border}mm)`, `calc(100vh - ${border}mm)`]
  const turned = fit === 'actual' ? upright : [`calc(100vh - ${border}mm)`, `calc(100vw - ${border}mm)`]
  const sheet = `<div class="sheet"><img src="${url}" alt=""></div>`
  return `<!doctype html><html><head><title>Photobooth print</title><style>
    @page { size: ${size}; margin: 0; }
    html, body { margin: 0; padding: 0; background: #fff; }
    .sheet { position: relative; width: 100vw; height: 100vh; overflow: hidden; break-after: page; }
    .sheet:last-child { break-after: auto; }
    img { position: absolute; top: 50%; left: 50%; width: ${upright[0]}; height: ${upright[1]}; max-width: none;
      object-fit: contain; transform: translate(-50%, -50%); }
    ${
      square
        ? ''
        : `@media print and (orientation: ${landscape ? 'portrait' : 'landscape'}) {
      img { width: ${turned[0]}; height: ${turned[1]}; transform: translate(-50%, -50%) rotate(90deg); }
    }`
    }
  </style></head><body>${sheet.repeat(Math.max(1, copies))}</body></html>`
}

/** Open the system print dialog. A hidden iframe isolates the print CSS from the app. */
export function printImage(blob: Blob, layout: PrintLayout): Promise<void> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const iframe = document.createElement('iframe')
    iframe.setAttribute('aria-hidden', 'true')
    Object.assign(iframe.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' })
    document.body.appendChild(iframe)
    const cleanup = () => {
      setTimeout(() => {
        iframe.remove()
        URL.revokeObjectURL(url)
      }, 60_000)
    }
    const doc = iframe.contentDocument
    if (!doc || !iframe.contentWindow) {
      cleanup()
      reject(new Error('Printing is not available in this browser. Use Share or Save instead.'))
      return
    }
    doc.open()
    doc.write(buildPrintHtml(url, layout))
    doc.close()
    const imgs = Array.from(doc.images)
    Promise.all(imgs.map((i) => (i.complete ? Promise.resolve() : i.decode().catch(() => undefined))))
      .then(() => {
        try {
          iframe.contentWindow!.focus()
          iframe.contentWindow!.print()
          resolve()
        } catch (e) {
          reject(e)
        } finally {
          cleanup()
        }
      })
      .catch((e) => {
        cleanup()
        reject(e)
      })
  })
}

export async function shareImage(blob: Blob, fileName: string): Promise<void> {
  const file = new File([blob], fileName, { type: blob.type || 'image/jpeg' })
  if (!canShareFiles(blob)) throw new Error('Sharing files is not supported in this browser. Use Save instead.')
  await navigator.share({ files: [file], title: 'Photobooth photo' })
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Run a print/share/download request and record a PrintJob + session status. */
export async function runPrintJob(req: PrintRequest): Promise<{ ok: boolean; error?: string; note?: string }> {
  const id = uid()
  let note: string | undefined
  let status: 'sent' | 'failed' = 'sent'
  let errorMessage: string | undefined
  try {
    if (req.mode === 'print') await printImage(req.blob, req)
    else if (req.mode === 'laptop') note = await printOnStation(req.station, id, req.blob, req.photo, req.copies)
    else if (req.mode === 'share') await shareImage(req.blob, req.fileName)
    else downloadBlob(req.blob, req.fileName)
  } catch (e) {
    // User cancelling the share sheet is not a failure worth recording loudly.
    if ((e as DOMException)?.name === 'AbortError') return { ok: false }
    status = 'failed'
    errorMessage = (e as Error)?.message || 'Printing failed.'
  }
  await db.printJobs.add({
    id,
    outputId: req.outputId,
    sessionId: req.sessionId,
    copies: req.copies,
    mode: req.mode,
    printerName: req.printerName ?? '',
    status,
    errorMessage,
    createdAt: Date.now(),
  })
  const printStatus =
    status === 'failed'
      ? 'failed'
      : req.mode === 'print' || req.mode === 'laptop'
        ? 'printed'
        : req.mode === 'share'
          ? 'shared'
          : 'downloaded'
  await db.sessions.update(req.sessionId, { printStatus })
  return status === 'failed' ? { ok: false, error: errorMessage } : { ok: true, note }
}

export function photoSizeFor(profile: PrintProfile, twoUp: boolean): SizeIn {
  return twoUp ? { widthIn: 4, heightIn: 6 } : { widthIn: profile.widthIn, heightIn: profile.heightIn }
}

import { db } from '../db/database'
import type { PrintMode, PrintProfile } from '../types'
import { uid } from '../utils/misc'

export interface PrintRequest {
  outputId: string
  sessionId: string
  blob: Blob
  /** Physical page size in inches for the @page rule. */
  pageWidthIn: number
  pageHeightIn: number
  copies: number
  mode: PrintMode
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

/**
 * Open the system print dialog for an image sized exactly to the page.
 * A hidden iframe isolates print CSS from the app. Copies are rendered as
 * separate pages so they print even when the dialog's copies field is ignored.
 */
export function printImage(blob: Blob, widthIn: number, heightIn: number, copies = 1): Promise<void> {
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
    const pages = Array.from({ length: Math.max(1, copies) }, () => `<img src="${url}" alt="">`).join('')
    doc.open()
    doc.write(`<!doctype html><html><head><title>Photobooth print</title><style>
      @page { size: ${widthIn}in ${heightIn}in; margin: 0; }
      html, body { margin: 0; padding: 0; background: #fff; }
      img { display: block; width: ${widthIn}in; height: ${heightIn}in; object-fit: contain; page-break-after: always; break-after: page; }
      img:last-child { page-break-after: auto; break-after: auto; }
    </style></head><body>${pages}</body></html>`)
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
export async function runPrintJob(req: PrintRequest): Promise<{ ok: boolean; error?: string }> {
  let status: 'sent' | 'failed' = 'sent'
  let errorMessage: string | undefined
  try {
    if (req.mode === 'print') await printImage(req.blob, req.pageWidthIn, req.pageHeightIn, req.copies)
    else if (req.mode === 'share') await shareImage(req.blob, req.fileName)
    else downloadBlob(req.blob, req.fileName)
  } catch (e) {
    // User cancelling the share sheet is not a failure worth recording loudly.
    if ((e as DOMException)?.name === 'AbortError') return { ok: false }
    status = 'failed'
    errorMessage = (e as Error)?.message || 'Printing failed.'
  }
  await db.printJobs.add({
    id: uid(),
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
    status === 'failed' ? 'failed' : req.mode === 'print' ? 'printed' : req.mode === 'share' ? 'shared' : 'downloaded'
  await db.sessions.update(req.sessionId, { printStatus })
  return status === 'failed' ? { ok: false, error: errorMessage } : { ok: true }
}

export function pageSizeFor(profile: PrintProfile, twoUp: boolean): { widthIn: number; heightIn: number } {
  return twoUp ? { widthIn: 4, heightIn: 6 } : { widthIn: profile.widthIn, heightIn: profile.heightIn }
}

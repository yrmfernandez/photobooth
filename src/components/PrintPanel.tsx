import { useState } from 'react'
import { useSettings } from '../db/hooks'
import { twoUpStrip } from '../services/compositionService'
import { canShareFiles, photoSizeFor, runPrintJob } from '../services/printService'
import type { AppSettings, GeneratedOutput, PrintMode, Session, Template } from '../types'
import { isStrip, resolvePaper } from '../utils/printProfiles'
import { safeFileName } from '../utils/misc'
import { PaperSelect } from './PrintOptions'
import { Alert, Button } from './ui'

/** Send an output to the printer/share sheet/download, applying strip 2-up if configured. */
export async function sendOutput(
  output: GeneratedOutput,
  session: Session,
  template: Template | undefined,
  settings: AppSettings,
  mode: PrintMode,
  copies: number,
  eventName = 'photobooth',
) {
  const profile = template?.profile ?? {
    key: 'custom',
    name: 'Output',
    widthIn: output.pixelWidth / 300,
    heightIn: output.pixelHeight / 300,
    dpi: 300,
  }
  const twoUp = isStrip(profile) && settings.stripLayout === 'two-up-4x6'
  const blob = twoUp ? await twoUpStrip(output.blob, profile.dpi, settings.jpegQuality) : output.blob
  const photo = photoSizeFor(profile, twoUp)
  const ext = blob.type === 'image/png' ? 'png' : 'jpg'
  const stamp = new Date(session.startedAt).toISOString().replace(/[:T]/g, '-').slice(0, 19)
  return runPrintJob({
    outputId: output.id,
    sessionId: session.id,
    blob,
    photo,
    paper: resolvePaper(settings, photo),
    fit: settings.printFit,
    copies,
    mode,
    station: settings,
    printerName: settings.printerName,
    fileName: `${safeFileName(eventName)}_${stamp}.${ext}`,
  })
}

export function PrintPanel({
  output,
  session,
  template,
  eventName,
  dark = false,
}: {
  output: GeneratedOutput
  session: Session
  template?: Template
  eventName?: string
  dark?: boolean
}) {
  const settings = useSettings()
  // Settings load after the first render, so follow the default until the operator changes it.
  const [chosenCopies, setCopies] = useState<number>()
  const copies = chosenCopies ?? settings.defaultCopies
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string }>()
  const shareable = canShareFiles(output.blob)

  async function go(mode: PrintMode) {
    setBusy(true)
    setResult(undefined)
    const r = await sendOutput(output, session, template, settings, mode, copies, eventName)
    setBusy(false)
    if (r.ok) {
      setResult({
        ok: true,
        text:
          mode === 'laptop'
            ? r.note || 'Sent to the printer.'
            : mode === 'print'
              ? 'Opened the print step. Check that the paper size matches the paper in the printer.'
              : mode === 'share'
                ? 'Shared.'
                : 'Saved to Downloads.',
      })
    } else if (r.error) {
      setResult({ ok: false, text: `${r.error} Your photo is still saved — try Save or Share instead.` })
    }
  }

  const twoUp = template && isStrip(template.profile) && settings.stripLayout === 'two-up-4x6'

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <span className={dark ? 'text-slate-300' : 'text-slate-600'}>Copies</span>
        <Button size="sm" onClick={() => setCopies(Math.max(1, copies - 1))} aria-label="Fewer copies">
          −
        </Button>
        <span className="w-8 text-center text-xl font-semibold">{copies}</span>
        <Button size="sm" onClick={() => setCopies(Math.min(20, copies + 1))} aria-label="More copies">
          +
        </Button>
      </div>
      {!settings.stationEnabled && (
        <label className="flex flex-wrap items-center gap-3">
          <span className={dark ? 'text-slate-300' : 'text-slate-600'}>Paper</span>
          <PaperSelect className="!w-auto" />
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="lg" disabled={busy} onClick={() => go(settings.stationEnabled ? 'laptop' : 'print')}>
          {busy && settings.stationEnabled ? 'Printing…' : '🖨 Print'}
        </Button>
        {shareable && (
          <Button size="lg" disabled={busy} onClick={() => go('share')}>
            Share…
          </Button>
        )}
        <Button size="lg" disabled={busy} onClick={() => go('download')}>
          Save
        </Button>
      </div>
      <p className={`text-xs ${dark ? 'text-slate-400' : 'text-slate-500'}`}>
        {template ? `${+template.profile.widthIn.toFixed(2)}×${+template.profile.heightIn.toFixed(2)} in` : ''} · {output.pixelWidth}×
        {output.pixelHeight}px{twoUp ? ' · printed 2-up on 4×6 for cutting' : ''}
        {shareable ? ' · Share sends the image to a printer app' : ''}
      </p>
      {result && <Alert kind={result.ok ? 'ok' : 'error'}>{result.text}</Alert>}
    </div>
  )
}

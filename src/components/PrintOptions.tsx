import { useState } from 'react'
import { updateSettings } from '../db/database'
import { useSettings } from '../db/hooks'
import { stationUrl, testStation } from '../services/stationService'
import { PAPER_SIZES } from '../utils/printProfiles'
import { describeError } from '../utils/misc'
import { Alert, Button, Field, inputClass } from './ui'

/** Which paper is in the printer. Shared by Settings and the print panel. */
export function PaperSelect({ className = '' }: { className?: string }) {
  const s = useSettings()
  return (
    <select
      className={`${inputClass} ${className}`}
      value={s.paperSize}
      onChange={(e) => updateSettings({ paperSize: e.target.value })}
    >
      <option value="auto">Choose in print dialog</option>
      {PAPER_SIZES.map((p) => (
        <option key={p.key} value={p.key}>
          {p.name}
        </option>
      ))}
      <option value="design">Same as the design</option>
      <option value="custom">
        Custom ({s.customPaperWidthMm}×{s.customPaperHeightMm} mm)
      </option>
    </select>
  )
}

/** Manual / Automatic printing switch. Shared by Settings and the dashboard. */
export function PrintModeSwitch() {
  const auto = useSettings().autoPrintOnAccept
  const option = (value: boolean, label: string) => (
    <button
      type="button"
      aria-pressed={auto === value}
      onClick={() => updateSettings({ autoPrintOnAccept: value })}
      className={`min-h-12 flex-1 rounded-lg px-4 font-medium ${auto === value ? 'bg-rose-600 text-white shadow' : 'text-slate-700'}`}
    >
      {label}
    </button>
  )
  return (
    <div className="flex gap-1 rounded-xl bg-slate-100 p-1" role="group" aria-label="Printing mode">
      {option(false, 'Manual')}
      {option(true, 'Automatic')}
    </div>
  )
}

/** Where prints go: this tablet's print dialog, or the Photobooth Printer program on a laptop. */
export function PrinterConnection() {
  const s = useSettings()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string }>()
  const url = stationUrl(s.stationAddress)

  async function test() {
    setBusy(true)
    setResult(undefined)
    try {
      setResult({ ok: true, text: `Connected. Printer: ${await testStation(s)}` })
    } catch (e) {
      setResult({ ok: false, text: describeError(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Field label="Print with">
        <select
          className={inputClass}
          value={s.stationEnabled ? 'laptop' : 'tablet'}
          onChange={(e) => updateSettings({ stationEnabled: e.target.value === 'laptop' })}
        >
          <option value="tablet">This tablet (print dialog)</option>
          <option value="laptop">A laptop connected to the printer</option>
        </select>
      </Field>
      {s.stationEnabled && (
        <div className="space-y-3 rounded-xl bg-slate-50 p-3">
          <p className="text-sm text-slate-600">
            Open Photobooth Printer on the laptop and copy the address and code it shows. The first time, tap Open laptop
            page, approve the security warning (Advanced, then Proceed), then come back and test. If the browser asks to
            find devices on the local network, tap Allow.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Laptop address">
              <input
                className={inputClass}
                value={s.stationAddress}
                placeholder="192.168.137.1"
                autoCapitalize="none"
                onChange={(e) => updateSettings({ stationAddress: e.target.value })}
              />
            </Field>
            <Field label="Code">
              <input
                className={inputClass}
                value={s.stationCode}
                inputMode="numeric"
                maxLength={6}
                placeholder="6 digits"
                onChange={(e) => updateSettings({ stationCode: e.target.value.replace(/\D/g, '') })}
              />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!url} onClick={() => window.open(url!, '_blank', 'noopener')}>
              Open laptop page
            </Button>
            <Button variant="primary" disabled={busy || !url || s.stationCode.length !== 6} onClick={test}>
              {busy ? 'Testing…' : 'Test connection'}
            </Button>
          </div>
          {result && <Alert kind={result.ok ? 'ok' : 'error'}>{result.text}</Alert>}
        </div>
      )}
    </>
  )
}

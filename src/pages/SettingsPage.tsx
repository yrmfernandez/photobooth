import { useEffect, useRef, useState } from 'react'
import { updateSettings } from '../db/database'
import { useSettings } from '../db/hooks'
import { PaperSelect, PrinterConnection, PrintModeSwitch } from '../components/PrintOptions'
import { Alert, Button, Card, Field, inputClass, PageHeader, Toggle } from '../components/ui'
import { exportBackup, importBackup } from '../services/backupService'
import { listCameras, type CameraInfo } from '../services/cameraService'
import { downloadBlob, printImage } from '../services/printService'
import { printOnStation } from '../services/stationService'
import { getStorageInfo, requestPersistence, type StorageInfo } from '../services/storageService'
import { makeTestPattern } from '../services/testPrintService'
import type { AppSettings, PrintFit, PrintMode, StripLayout } from '../types'
import { describeError, formatBytes, todayIso, uid } from '../utils/misc'
import { PRESET_PROFILES, resolvePaper } from '../utils/printProfiles'

export function SettingsPage() {
  const s = useSettings()
  const set = (patch: Partial<AppSettings>) => updateSettings(patch)
  const [storage, setStorage] = useState<StorageInfo>()
  const [cameras, setCameras] = useState<CameraInfo[]>([])
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error' | 'info'; text: string }>()
  const [busy, setBusy] = useState(false)
  const [testProfile, setTestProfile] = useState('4r-landscape')
  const [pinDraft, setPinDraft] = useState('')
  const importRef = useRef<HTMLInputElement>(null)

  const refreshStorage = () => getStorageInfo().then(setStorage)
  useEffect(() => {
    refreshStorage()
    listCameras().then(setCameras).catch(() => undefined)
  }, [])

  async function doExport() {
    setBusy(true)
    try {
      downloadBlob(await exportBackup(), `photobooth_full_backup_${todayIso()}.zip`)
      setMsg({ kind: 'ok', text: 'Backup downloaded. Copy it off the tablet (e.g. to a computer or cloud drive) for safety.' })
    } catch (e) {
      setMsg({ kind: 'error', text: describeError(e) })
    } finally {
      setBusy(false)
    }
  }

  async function doImport(file?: File) {
    if (!file) return
    setBusy(true)
    try {
      const r = await importBackup(file)
      const fmt = (o: Record<string, number>) =>
        Object.entries(o).map(([k, v]) => `${v} ${k}`).join(', ') || 'nothing'
      setMsg({ kind: 'ok', text: `Imported ${fmt(r.added)}. Skipped (already present): ${fmt(r.skipped)}.` })
      refreshStorage()
    } catch (e) {
      setMsg({ kind: 'error', text: describeError(e) })
    } finally {
      setBusy(false)
      if (importRef.current) importRef.current.value = ''
    }
  }

  async function testPrint() {
    const p = PRESET_PROFILES.find((x) => x.key === testProfile)!
    try {
      const blob = await makeTestPattern(p)
      if (s.stationEnabled) {
        const note = await printOnStation(s, uid(), blob, p, 1)
        setMsg({ kind: 'ok', text: note || 'Test sheet sent to the printer.' })
      } else await printImage(blob, { photo: p, paper: resolvePaper(s, p), fit: s.printFit, copies: 1 })
    } catch (e) {
      setMsg({ kind: 'error', text: describeError(e) })
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader title="Settings" />
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="mb-3 font-semibold">Printing</h2>
          <div className="space-y-3">
            <PrinterConnection />
            <PrintModeSwitch />
            <p className="text-sm text-slate-500">
              {s.autoPrintOnAccept
                ? `Automatic: printing starts as soon as the photo is accepted.${s.stationEnabled ? '' : ' The tablet may still ask you to confirm.'}`
                : 'Manual: nothing prints until someone taps Print.'}
            </p>
            <div className="grid grid-cols-2 gap-3">
              {!s.stationEnabled && (
                <>
                  <Field label="Paper in the printer">
                    <PaperSelect />
                  </Field>
                  <Field label="Photo size on paper">
                    <select
                      className={inputClass}
                      value={s.printFit}
                      onChange={(e) => set({ printFit: e.target.value as PrintFit })}
                    >
                      <option value="fill">Fill the paper</option>
                      <option value="margin">Fill, with a 3 mm white border</option>
                      <option value="actual">Actual size, centred</option>
                    </select>
                  </Field>
                  {s.paperSize === 'custom' &&
                    (['customPaperWidthMm', 'customPaperHeightMm'] as const).map((k) => (
                      <Field key={k} label={k === 'customPaperWidthMm' ? 'Paper width (mm)' : 'Paper height (mm)'}>
                        <input
                          key={s[k]}
                          type="number"
                          min={25}
                          max={500}
                          className={inputClass}
                          defaultValue={s[k]}
                          onBlur={(e) => set({ [k]: Math.min(500, Math.max(25, +e.target.value || s[k])) })}
                        />
                      </Field>
                    ))}
                </>
              )}
              <Field label="Default copies">
                <input
                  type="number"
                  min={1}
                  max={20}
                  className={inputClass}
                  value={s.defaultCopies}
                  onChange={(e) => set({ defaultCopies: Math.min(20, Math.max(1, +e.target.value || 1)) })}
                />
              </Field>
              <Field label="Printer name (for records)">
                <input
                  className={inputClass}
                  value={s.printerName}
                  placeholder="e.g. Epson L121"
                  onChange={(e) => set({ printerName: e.target.value })}
                />
              </Field>
              <Field label="2×6 strips" hint="How strips are printed.">
                <select
                  className={inputClass}
                  value={s.stripLayout}
                  onChange={(e) => set({ stripLayout: e.target.value as StripLayout })}
                >
                  <option value="single">On 2×6 paper</option>
                  <option value="two-up-4x6">Two strips on 4×6, then cut</option>
                </select>
              </Field>
              <Field label="Output file">
                <select
                  className={inputClass}
                  value={s.outputFormat}
                  onChange={(e) => set({ outputFormat: e.target.value as AppSettings['outputFormat'] })}
                >
                  <option value="image/jpeg">JPEG (smaller)</option>
                  <option value="image/png">PNG (lossless, larger)</option>
                </select>
              </Field>
            </div>
            {s.autoPrintOnAccept && !s.stationEnabled && (
              <Field label="Automatic action">
                <select
                  className={inputClass}
                  value={s.defaultPrintMode}
                  onChange={(e) => set({ defaultPrintMode: e.target.value as PrintMode })}
                >
                  <option value="print">Open print dialog</option>
                  <option value="share">Open share sheet (printer app)</option>
                  <option value="download">Save to tablet</option>
                </select>
              </Field>
            )}
            <div className="flex flex-wrap items-end gap-2 border-t border-slate-200 pt-3">
              <Field label="Test print">
                <select className={inputClass} value={testProfile} onChange={(e) => setTestProfile(e.target.value)}>
                  {PRESET_PROFILES.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Button onClick={testPrint}>Print test sheet</Button>
              <Button
                variant="ghost"
                onClick={async () => {
                  const p = PRESET_PROFILES.find((x) => x.key === testProfile)!
                  downloadBlob(await makeTestPattern(p), `test_${p.key}.png`)
                }}
              >
                Save test sheet
              </Button>
            </div>
            <p className="text-xs text-slate-500">
              The test sheet has borders at the paper edge, 0.1" and 0.25", and 1-inch ruler ticks — use it to check
              cropping, scaling (should be 100% / actual size), orientation and colour.
            </p>
          </div>
        </Card>

        <Card>
          <h2 className="mb-3 font-semibold">Capture</h2>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Countdown (seconds)">
                <input
                  type="number"
                  min={1}
                  max={10}
                  className={inputClass}
                  value={s.countdownSeconds}
                  onChange={(e) => set({ countdownSeconds: Math.min(10, Math.max(1, +e.target.value || 3)) })}
                />
              </Field>
              <Field label="Pause between shots (s)">
                <input
                  type="number"
                  min={0}
                  max={10}
                  className={inputClass}
                  value={s.intervalSeconds}
                  onChange={(e) => set({ intervalSeconds: Math.min(10, Math.max(0, +e.target.value || 0)) })}
                />
              </Field>
              <Field label="Retakes per photo" hint="0 = unlimited">
                <input
                  type="number"
                  min={0}
                  max={10}
                  className={inputClass}
                  value={s.retakeLimit}
                  onChange={(e) => set({ retakeLimit: Math.min(10, Math.max(0, +e.target.value || 0)) })}
                />
              </Field>
              <Field label="Default camera">
                <select
                  className={inputClass}
                  value={s.preferredCameraId ?? ''}
                  onChange={(e) => set({ preferredCameraId: e.target.value || undefined })}
                >
                  <option value="">Front camera (default)</option>
                  {cameras.map((c) => (
                    <option key={c.deviceId} value={c.deviceId}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Booth screen direction">
                <select
                  className={inputClass}
                  value={s.screenDirection}
                  onChange={(e) => set({ screenDirection: e.target.value as AppSettings['screenDirection'] })}
                >
                  <option value="auto">Automatic</option>
                  <option value="landscape">Always landscape</option>
                  <option value="portrait">Always portrait</option>
                </select>
              </Field>
              <Field label="Turn photos" hint="Change only if guests come out sideways.">
                <select
                  className={inputClass}
                  value={s.photoRotation}
                  onChange={(e) =>
                    set({
                      photoRotation:
                        e.target.value === 'auto' ? 'auto' : (+e.target.value as AppSettings['photoRotation']),
                    })
                  }
                >
                  <option value="auto">Automatic</option>
                  <option value={0}>Don't turn</option>
                  <option value={90}>Quarter turn left</option>
                  <option value={270}>Quarter turn right</option>
                  <option value={180}>Upside down</option>
                </select>
              </Field>
            </div>
            <Toggle
              label="Flash"
              hint="Lights the screen bright white for each shot, so it works with the front camera. Set the tablet's brightness to maximum for the best effect."
              checked={s.flash}
              onChange={(v) => set({ flash: v })}
            />
            <Toggle
              label="Mirror image"
              hint="Show and save photos like a mirror (natural for the front camera)."
              checked={s.mirror}
              onChange={(v) => set({ mirror: v })}
            />
            <Toggle
              label="Guests review & retake"
              hint="Show the composed preview with per-photo retake before creating the print."
              checked={s.guestPreview}
              onChange={(v) => set({ guestPreview: v })}
            />
          </div>
        </Card>

        <Card>
          <h2 className="mb-3 font-semibold">Storage &amp; backup</h2>
          {storage?.supported ? (
            <div className="space-y-2 text-sm">
              <p>
                Using <strong>{formatBytes(storage.usage)}</strong> of about {formatBytes(storage.quota)} available to
                this app.
              </p>
              {storage.low && <Alert kind="warn">Storage is low. Export a backup and delete old sessions.</Alert>}
              <p>
                Protected from automatic clean-up:{' '}
                <strong className={storage.persisted ? 'text-emerald-700' : 'text-amber-700'}>
                  {storage.persisted ? 'Yes' : 'No'}
                </strong>
              </p>
              {!storage.persisted && (
                <Button
                  size="sm"
                  onClick={async () => {
                    const ok = await requestPersistence()
                    setMsg({
                      kind: ok ? 'ok' : 'info',
                      text: ok
                        ? 'Storage is now protected.'
                        : 'The browser declined. Installing the app to the home screen usually allows this.',
                    })
                    refreshStorage()
                  }}
                >
                  Protect my data
                </Button>
              )}
            </div>
          ) : (
            <p className="text-sm text-slate-500">This browser does not report storage usage.</p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={doExport} disabled={busy}>
              Export full backup (ZIP)
            </Button>
            <Button onClick={() => importRef.current?.click()} disabled={busy}>
              Import backup…
            </Button>
            <input
              ref={importRef}
              type="file"
              accept=".zip,application/zip"
              hidden
              onChange={(e) => doImport(e.target.files?.[0])}
            />
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Clearing the browser's site data deletes everything. Keep a backup copy off the tablet.
          </p>
        </Card>

        <Card>
          <h2 className="mb-3 font-semibold">Security &amp; privacy</h2>
          <div className="space-y-3">
            <Field
              label="Operator PIN"
              hint={s.adminPin ? 'A PIN is set — guests need it to leave the booth screen.' : 'Optional. Required to exit the booth screen.'}
            >
              <div className="flex gap-2">
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={8}
                  className={inputClass}
                  value={pinDraft}
                  placeholder={s.adminPin ? '••••' : '4–8 digits'}
                  onChange={(e) => setPinDraft(e.target.value.replace(/\D/g, ''))}
                />
                <Button
                  disabled={pinDraft.length < 4}
                  onClick={() => {
                    set({ adminPin: pinDraft })
                    setPinDraft('')
                    setMsg({ kind: 'ok', text: 'PIN saved.' })
                  }}
                >
                  Set
                </Button>
                {s.adminPin && (
                  <Button variant="danger" onClick={() => set({ adminPin: '' })}>
                    Remove
                  </Button>
                )}
              </div>
            </Field>
            <Field label="Privacy notice on the booth screen">
              <textarea
                className={`${inputClass} min-h-20 py-2`}
                value={s.privacyNotice}
                onChange={(e) => set({ privacyNotice: e.target.value })}
              />
            </Field>
          </div>
        </Card>

        <Card>
          <h2 className="mb-3 font-semibold">About</h2>
          <ul className="space-y-1 text-sm text-slate-600">
            <li>Version {__APP_VERSION__} (built {__BUILD_TIME__})</li>
            <li>Secure context (camera allowed): {window.isSecureContext ? 'Yes' : 'No — open over HTTPS'}</li>
            <li>Installed as app: {matchMedia('(display-mode: standalone)').matches ? 'Yes' : 'No'}</li>
            <li>Offline support: {'serviceWorker' in navigator ? 'Available' : 'Not supported'}</li>
            <li>Browser: {navigator.userAgent}</li>
          </ul>
        </Card>
      </div>
    </div>
  )
}

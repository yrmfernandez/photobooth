import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { db } from '../db/database'
import { useObjectUrl } from '../db/hooks'
import { PhotoSlotEditor } from '../components/PhotoSlotEditor'
import { Alert, Button, Card, Field, inputClass, PageHeader } from '../components/ui'
import { detectOpenings, hexToRgb, importDesign, ImageImportError, keyOutColor, slotCoverage } from '../services/imageImportService'
import type { DesignMode, PhotoSlot, Template, Units } from '../types'
import { clampSlot } from '../utils/geometry'
import { describeError, uid } from '../utils/misc'
import {
  DEFAULT_DPI,
  formatProfile,
  fromInches,
  getPreset,
  PRESET_PROFILES,
  profilePixels,
  toInches,
} from '../utils/printProfiles'
import { LAYOUT_PRESETS, makeSlot } from '../utils/slotLayouts'
import { compactShots, repeatAcrossStrips, shotCount, slotShot, uniquePhotos } from '../utils/shots'

export function newTemplate(): Template {
  const profile = { ...getPreset('4r-portrait')! }
  return {
    id: uid(),
    name: 'Untitled design',
    designMode: 'none',
    backgroundColor: '#ffffff',
    profile,
    slots: LAYOUT_PRESETS[1].build(profile.widthIn, profile.heightIn),
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
}

export function TemplateEditorPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [draft, setDraft] = useState<Template>()
  const [selectedId, setSelectedId] = useState<string>()
  const [message, setMessage] = useState<{ kind: 'error' | 'ok' | 'warn' | 'info'; text: string }>()
  const [busy, setBusy] = useState(false)
  const [units, setUnits] = useState<Units>('in')
  const [sample, setSample] = useState<Blob>()
  const [dirty, setDirty] = useState(false)
  const [keyColor, setKeyColor] = useState('#00ff00')
  const [keyTolerance, setKeyTolerance] = useState(60)
  const designInput = useRef<HTMLInputElement>(null)
  const sampleInput = useRef<HTMLInputElement>(null)
  const designUrl = useObjectUrl(draft?.design)

  useEffect(() => {
    if (!id || id === 'new') {
      setDraft(newTemplate())
      return
    }
    db.templates.get(id).then((t) => {
      if (t) setDraft(t)
      else setMessage({ kind: 'error', text: 'This design no longer exists.' })
    })
  }, [id])

  // Warn when an overlay design covers photo spots (e.g. placeholder pictures left in).
  const [covered, setCovered] = useState<number[]>([])
  const coverKey = draft ? `${draft.designMode}|${draft.slots.map((s) => [s.x, s.y, s.width, s.height].join()).join(';')}` : ''
  useEffect(() => {
    if (!draft?.design || draft.designMode !== 'overlay' || !draft.slots.length) {
      setCovered([])
      return
    }
    let cancelled = false
    const t = setTimeout(async () => {
      const cov = await slotCoverage(draft.design!, draft.slots).catch(() => ({}) as Record<string, number>)
      if (!cancelled) setCovered(draft.slots.flatMap((s, i) => ((cov[s.id] ?? 0) > 0.5 ? [i + 1] : [])))
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.design, coverKey])

  const slotKey = draft?.slots.map((s) => s.id).join() ?? ''
  const samplePhotos = useMemo(
    () => (sample && slotKey ? Object.fromEntries(slotKey.split(',').map((id) => [id, sample])) : undefined),
    [sample, slotKey],
  )

  if (!draft) {
    return message ? <Alert kind="error">{message.text}</Alert> : <p className="text-slate-500">Loading…</p>
  }

  const update = (patch: Partial<Template>) => {
    setDraft((d) => (d ? { ...d, ...patch } : d))
    setDirty(true)
  }
  const setSlots = (slots: PhotoSlot[]) => update({ slots: compactShots(slots) })
  const shots = shotCount(draft)
  const repeating = shots < draft.slots.length
  const selected = draft.slots.find((s) => s.id === selectedId)
  const updateSelected = (patch: Partial<PhotoSlot>) =>
    selected && setSlots(draft.slots.map((s) => (s.id === selected.id ? clampSlot({ ...s, ...patch }) : s)))

  const { width: pxW, height: pxH } = profilePixels(draft.profile)
  const designAspect = draft.designWidth && draft.designHeight ? draft.designWidth / draft.designHeight : undefined
  const aspectMismatch = designAspect && draft.designMode !== 'none' && Math.abs(designAspect / (pxW / pxH) - 1) > 0.02

  async function onDesignFile(file: File | undefined) {
    if (!file) return
    setBusy(true)
    setMessage(undefined)
    try {
      const img = await importDesign(file)
      const patch: Partial<Template> = {
        design: img.blob,
        designWidth: img.width,
        designHeight: img.height,
        designMode: img.hasTransparency ? 'overlay' : 'background',
      }
      if (draft!.name === 'Untitled design') patch.name = file.name.replace(/\.[^.]+$/, '')
      // Pick the preset whose orientation matches the design.
      const ratio = img.width / img.height
      const match = PRESET_PROFILES.find((p) => Math.abs(p.widthIn / p.heightIn / ratio - 1) < 0.02)
      if (match) patch.profile = { ...match, dpi: draft!.profile.dpi }
      update(patch)
      setMessage({
        kind: 'ok',
        text: img.hasTransparency
          ? 'Transparent PNG detected — set to Overlay mode. Tap "Detect openings" to place slots automatically.'
          : 'Design loaded as a background. If the photo areas are filled with a flat colour (e.g. green), use "Make a colour transparent" below so stickers can sit on top of the photos.',
      })
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof ImageImportError ? e.message : describeError(e) })
    } finally {
      setBusy(false)
      if (designInput.current) designInput.current.value = ''
    }
  }

  async function onDetect() {
    if (!draft?.design) return
    setBusy(true)
    try {
      const rects = await detectOpenings(draft.design)
      if (!rects.length) {
        setMessage({ kind: 'warn', text: 'No transparent openings were found. Add slots manually instead.' })
      } else {
        // Overlap slightly behind the frame so no gap shows at the edges.
        const bleed = 0.004
        const found = rects.map((r, i) =>
          clampSlot(
            makeSlot({ x: r.x - bleed, y: r.y - bleed, width: r.width + 2 * bleed, height: r.height + 2 * bleed }, i),
          ),
        )
        const paired = repeatAcrossStrips(found)
        setSlots(paired ?? found)
        setSelectedId(undefined)
        setMessage({
          kind: 'ok',
          text: paired
            ? `Found ${rects.length} openings in ${rects.length / shotCount({ slots: paired })} matching strips. Guests take ${shotCount({ slots: paired })} photos and each one is printed in every strip. Check alignment in the preview.`
            : `Found ${rects.length} opening${rects.length > 1 ? 's' : ''}. Check alignment in the preview.`,
        })
      }
    } catch (e) {
      setMessage({ kind: 'error', text: describeError(e) })
    } finally {
      setBusy(false)
    }
  }

  async function onKeyOut() {
    if (!draft?.design) return
    setBusy(true)
    try {
      const { blob, transparentRatio } = await keyOutColor(draft.design, hexToRgb(keyColor), keyTolerance)
      if (transparentRatio < 0.01) {
        setMessage({ kind: 'warn', text: 'Almost nothing matched that colour. Check the colour or raise the tolerance.' })
        return
      }
      update({ design: blob, designMode: 'overlay' })
      setMessage({
        kind: 'ok',
        text: `${Math.round(transparentRatio * 100)}% of the design is now transparent and set to Overlay mode. Tap "Detect openings" to place the photo spots.`,
      })
    } catch (e) {
      setMessage({ kind: 'error', text: describeError(e) })
    } finally {
      setBusy(false)
    }
  }

  async function onSave() {
    if (!draft) return
    if (!draft.name.trim()) return setMessage({ kind: 'error', text: 'Please give the design a name.' })
    if (!draft.slots.length) return setMessage({ kind: 'error', text: 'Add at least one photo slot.' })
    setBusy(true)
    try {
      await db.templates.put({ ...draft, name: draft.name.trim(), updatedAt: Date.now() })
      setDirty(false)
      navigate('/templates')
    } catch (e) {
      setMessage({ kind: 'error', text: describeError(e) })
    } finally {
      setBusy(false)
    }
  }

  function setProfileKey(key: string) {
    const p = key === 'custom' ? { ...draft!.profile, key: 'custom', name: 'Custom' } : { ...getPreset(key)!, dpi: draft!.profile.dpi }
    update({ profile: p })
  }

  function matchDesignAspect() {
    if (!designAspect) return
    const w = draft!.profile.widthIn
    update({ profile: { ...draft!.profile, key: 'custom', name: 'Custom', heightIn: +(w / designAspect).toFixed(3) } })
  }

  function addSlot() {
    const s = makeSlot({ x: 0.3, y: 0.3, width: 0.4, height: 0.3 }, draft!.slots.length)
    if (repeating) s.photoIndex = shots
    setSlots([...draft!.slots, s])
    setSelectedId(s.id)
  }

  function moveSlot(dir: -1 | 1) {
    if (!selected) return
    const idx = draft!.slots.findIndex((s) => s.id === selected.id)
    const j = idx + dir
    if (j < 0 || j >= draft!.slots.length) return
    const slots = [...draft!.slots]
    ;[slots[idx], slots[j]] = [slots[j], slots[idx]]
    setSlots(slots.map((s, i) => ({ ...s, zIndex: i })))
  }

  const pct = (v: number) => +(v * 100).toFixed(1)

  return (
    <div>
      <PageHeader
        title={id === 'new' ? 'New design' : 'Edit design'}
        subtitle={formatProfile(draft.profile)}
        actions={
          <>
            <Button
              onClick={() => {
                if (!dirty || confirm('Discard unsaved changes?')) navigate('/templates')
              }}
            >
              Cancel
            </Button>
            <Button variant="primary" onClick={onSave} disabled={busy}>
              Save design
            </Button>
          </>
        }
      />
      {covered.length > 0 && (
        <div className="mb-4">
          <Alert kind="error">
            <strong>Photos will be hidden.</strong> The design covers photo spot{covered.length > 1 ? 's' : ''}{' '}
            {covered.join(', ')} with solid pixels, and in Overlay mode photos are drawn underneath the design. Remove
            the placeholder pictures in your design tool and leave those areas transparent (Canva Pro: PNG with
            transparent background) or fill them with flat green #00FF00 and use "Make a colour transparent" below.
          </Alert>
        </div>
      )}
      {message && (
        <div className="mb-4">
          <Alert kind={message.kind}>{message.text}</Alert>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card className="self-start">
          <PhotoSlotEditor
            template={draft}
            samplePhotos={samplePhotos}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onChange={setSlots}
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={addSlot}>
              + Add slot
            </Button>
            {draft.design && draft.designMode === 'overlay' && (
              <Button size="sm" onClick={onDetect} disabled={busy}>
                Detect openings
              </Button>
            )}
            {draft.slots.length > 1 && (
              <Button
                size="sm"
                onClick={() => {
                  if (repeating) return setSlots(uniquePhotos(draft.slots))
                  const paired = repeatAcrossStrips(draft.slots)
                  if (paired) setSlots(paired)
                  else
                    setMessage({
                      kind: 'warn',
                      text: 'Couldn\'t find matching side-by-side strips. Set "Photo #" on each spot instead.',
                    })
                }}
              >
                {repeating ? 'Each spot its own photo' : 'Same photos in each strip'}
              </Button>
            )}
            <select
              className={`${inputClass} !min-h-10 !w-auto text-sm`}
              value=""
              onChange={(e) => {
                const p = LAYOUT_PRESETS.find((x) => x.key === e.target.value)
                if (p && (!draft.slots.length || confirm('Replace all slots with this layout?'))) {
                  setSlots(p.build(draft.profile.widthIn, draft.profile.heightIn))
                  setSelectedId(undefined)
                }
              }}
            >
              <option value="">Quick layout…</option>
              {LAYOUT_PRESETS.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </select>
            <Button size="sm" variant="ghost" onClick={() => sampleInput.current?.click()}>
              {sample ? 'Change sample photo' : 'Use my sample photo'}
            </Button>
            {sample && (
              <Button size="sm" variant="ghost" onClick={() => setSample(undefined)}>
                Clear sample
              </Button>
            )}
            <input
              ref={sampleInput}
              type="file"
              accept="image/png,image/jpeg"
              hidden
              onChange={(e) => setSample(e.target.files?.[0])}
            />
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Drag a slot to move it; drag the round corner handles to resize. The preview uses the same renderer as the
            final print.{' '}
            <strong>
              Guests take {shots} photo{shots === 1 ? '' : 's'}
              {repeating ? `, shown in ${draft.slots.length} spots` : ''}.
            </strong>
          </p>
        </Card>

        <div className="space-y-4">
          {selected ? (
            <Card>
              <div className="mb-3 flex items-center justify-between">
                <h2 className="font-semibold">Spot showing photo {slotShot(draft, selected) + 1}</h2>
                <Button size="sm" variant="ghost" onClick={() => setSelectedId(undefined)}>
                  Done
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {(['x', 'y', 'width', 'height'] as const).map((k) => (
                  <Field key={k} label={`${k === 'x' ? 'Left' : k === 'y' ? 'Top' : k[0].toUpperCase() + k.slice(1)} (%)`}>
                    <input
                      type="number"
                      step="0.1"
                      className={inputClass}
                      value={pct(selected[k])}
                      onChange={(e) => updateSelected({ [k]: (parseFloat(e.target.value) || 0) / 100 })}
                    />
                  </Field>
                ))}
                <Field label="Photo #" hint="Spots with the same number show the same photo.">
                  <select
                    className={inputClass}
                    value={slotShot(draft, selected)}
                    onChange={(e) => {
                      // Make every slot's index explicit before changing one.
                      const explicit = draft.slots.map((s) => ({ ...s, photoIndex: slotShot(draft, s) }))
                      setSlots(explicit.map((s) => (s.id === selected.id ? { ...s, photoIndex: +e.target.value } : s)))
                    }}
                  >
                    {Array.from({ length: Math.min(draft.slots.length, shots + 1) }, (_, i) => (
                      <option key={i} value={i}>
                        Photo {i + 1}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Rotation (°)">
                  <input
                    type="number"
                    step="1"
                    className={inputClass}
                    value={selected.rotation}
                    onChange={(e) => updateSelected({ rotation: parseFloat(e.target.value) || 0 })}
                  />
                </Field>
                <Field label="Fit">
                  <select
                    className={inputClass}
                    value={selected.fitMode}
                    onChange={(e) => updateSelected({ fitMode: e.target.value as PhotoSlot['fitMode'] })}
                  >
                    <option value="cover">Fill &amp; crop</option>
                    <option value="contain">Fit whole photo</option>
                  </select>
                </Field>
                <Field label="Crop horizontal">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    className="w-full accent-rose-600"
                    value={selected.cropX}
                    onChange={(e) => updateSelected({ cropX: +e.target.value })}
                  />
                </Field>
                <Field label="Crop vertical">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    className="w-full accent-rose-600"
                    value={selected.cropY}
                    onChange={(e) => updateSelected({ cropY: +e.target.value })}
                  />
                </Field>
              </div>
              <p className="mt-2 text-xs text-slate-500">
                {Math.round(selected.width * pxW)}×{Math.round(selected.height * pxH)}px at print size
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" onClick={() => moveSlot(-1)}>
                  ↑ Earlier
                </Button>
                <Button size="sm" onClick={() => moveSlot(1)}>
                  ↓ Later
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    const c = clampSlot({ ...selected, id: makeSlot(selected).id, x: selected.x + 0.03, y: selected.y + 0.03, zIndex: draft.slots.length })
                    setSlots([...draft.slots, c])
                    setSelectedId(c.id)
                  }}
                >
                  Duplicate
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => {
                    setSlots(draft.slots.filter((s) => s.id !== selected.id))
                    setSelectedId(undefined)
                  }}
                >
                  Delete
                </Button>
              </div>
              <p className="mt-2 text-xs text-slate-500">Photo 1 is the first picture taken, photo 2 the second, and so on.</p>
            </Card>
          ) : null}

          <Card>
            <h2 className="mb-3 font-semibold">Design</h2>
            <div className="space-y-3">
              <Field label="Name">
                <input className={inputClass} value={draft.name} onChange={(e) => update({ name: e.target.value })} />
              </Field>
              <div className="flex items-center gap-3">
                {designUrl && (
                  <img
                    src={designUrl}
                    alt=""
                    className="h-16 w-16 rounded-lg border border-slate-200 bg-[repeating-conic-gradient(#e2e8f0_0_25%,#fff_0_50%)] bg-[length:12px_12px] object-contain"
                  />
                )}
                <Button onClick={() => designInput.current?.click()} disabled={busy}>
                  {draft.design ? 'Replace image' : 'Upload PNG/JPG'}
                </Button>
                {draft.design && (
                  <Button
                    variant="ghost"
                    onClick={() =>
                      update({ design: undefined, designWidth: undefined, designHeight: undefined, designMode: 'none' })
                    }
                  >
                    Remove
                  </Button>
                )}
                <input
                  ref={designInput}
                  type="file"
                  accept="image/png,image/jpeg"
                  hidden
                  onChange={(e) => onDesignFile(e.target.files?.[0])}
                />
              </div>
              {draft.design && (
                <Field
                  label="How is the design used?"
                  hint={
                    draft.designMode === 'overlay'
                      ? 'Photos are drawn underneath; transparent areas of the PNG reveal them.'
                      : 'Photos are drawn on top of the design.'
                  }
                >
                  <select
                    className={inputClass}
                    value={draft.designMode}
                    onChange={(e) => update({ designMode: e.target.value as DesignMode })}
                  >
                    <option value="background">Background (photos on top)</option>
                    <option value="overlay">Overlay frame (photos underneath)</option>
                  </select>
                </Field>
              )}
              {draft.design && (
                <details className="rounded-xl border border-slate-200 p-3" open={draft.designMode === 'background'}>
                  <summary className="cursor-pointer font-medium text-slate-800">Make a colour transparent</summary>
                  <p className="mt-2 text-xs text-slate-500">
                    For designs without transparency (e.g. Canva Free): fill each photo area with one flat colour that
                    isn't used elsewhere — bright green #00FF00 works well — export as PNG, upload, then remove that
                    colour here. Stickers on top of the photo areas stay on top.
                  </p>
                  <div className="mt-3 flex flex-wrap items-end gap-3">
                    <Field label="Colour">
                      <input
                        type="color"
                        className="h-12 w-20 rounded-lg border border-slate-300"
                        value={keyColor}
                        onChange={(e) => setKeyColor(e.target.value)}
                      />
                    </Field>
                    <Field label={`Tolerance (${keyTolerance})`}>
                      <input
                        type="range"
                        min={10}
                        max={150}
                        step={5}
                        className="w-36 accent-rose-600"
                        value={keyTolerance}
                        onChange={(e) => setKeyTolerance(+e.target.value)}
                      />
                    </Field>
                    <Button onClick={onKeyOut} disabled={busy}>
                      Remove colour
                    </Button>
                  </div>
                </details>
              )}
              <Field label="Background colour" hint="Shown behind everything and in empty areas.">
                <input
                  type="color"
                  className="h-12 w-24 rounded-lg border border-slate-300"
                  value={draft.backgroundColor}
                  onChange={(e) => update({ backgroundColor: e.target.value })}
                />
              </Field>
            </div>
          </Card>

          <Card>
            <h2 className="mb-3 font-semibold">Print size</h2>
            <div className="space-y-3">
              <Field label="Profile">
                <select className={inputClass} value={draft.profile.key} onChange={(e) => setProfileKey(e.target.value)}>
                  {PRESET_PROFILES.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.name}
                    </option>
                  ))}
                  <option value="custom">Custom size…</option>
                </select>
              </Field>
              {draft.profile.key === 'custom' && (
                <div className="grid grid-cols-3 gap-2">
                  <Field label={`Width (${units})`}>
                    <input
                      type="number"
                      step="0.01"
                      min="0.5"
                      className={inputClass}
                      value={+fromInches(draft.profile.widthIn, units).toFixed(2)}
                      onChange={(e) =>
                        update({ profile: { ...draft.profile, widthIn: Math.max(0.5, toInches(+e.target.value || 0, units)) } })
                      }
                    />
                  </Field>
                  <Field label={`Height (${units})`}>
                    <input
                      type="number"
                      step="0.01"
                      min="0.5"
                      className={inputClass}
                      value={+fromInches(draft.profile.heightIn, units).toFixed(2)}
                      onChange={(e) =>
                        update({ profile: { ...draft.profile, heightIn: Math.max(0.5, toInches(+e.target.value || 0, units)) } })
                      }
                    />
                  </Field>
                  <Field label="Units">
                    <select className={inputClass} value={units} onChange={(e) => setUnits(e.target.value as Units)}>
                      <option value="in">in</option>
                      <option value="mm">mm</option>
                    </select>
                  </Field>
                </div>
              )}
              <Field label="Resolution (DPI)" hint="300 DPI is standard for photo printing.">
                <input
                  type="number"
                  min={72}
                  max={600}
                  step={1}
                  className={inputClass}
                  value={draft.profile.dpi}
                  onChange={(e) =>
                    update({ profile: { ...draft.profile, dpi: Math.min(600, Math.max(72, +e.target.value || DEFAULT_DPI)) } })
                  }
                />
              </Field>
              <p className="text-sm text-slate-600">
                Output: <strong>{pxW}×{pxH}px</strong>
              </p>
              {aspectMismatch && (
                <Alert kind="warn">
                  The design's shape ({draft.designWidth}×{draft.designHeight}) doesn't match this paper size, so its
                  edges will be cropped.{' '}
                  <button className="font-semibold underline" onClick={matchDesignAspect}>
                    Match design shape
                  </button>
                </Alert>
              )}
              {draft.design && draft.designWidth! < pxW * 0.75 && (
                <Alert kind="warn">
                  The design is only {draft.designWidth}px wide; it may look soft when printed at {pxW}px.
                </Alert>
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}

import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { db, updateSettings } from '../db/database'
import { useObjectUrl, useSettingsLoaded } from '../db/hooks'
import { PrintPanel, sendOutput } from '../components/PrintPanel'
import { TemplatePreview } from '../components/TemplatePreview'
import { Button } from '../components/ui'
import {
  CameraError,
  captureFrame,
  listCameras,
  startCamera,
  setTorch,
  stopStream,
  waitForFreshFrame,
  type CameraInfo,
} from '../services/cameraService'
import { createSession, finalizeSession, savePhoto } from '../services/sessionService'
import type { BoothEvent, CapturedPhoto, GeneratedOutput, Session, Template } from '../types'
import { describeError, wait } from '../utils/misc'
import { mapShotsToSlots, shotCount, slotShot } from '../utils/shots'
import { cropGuideRect } from '../utils/geometry'
import { focalBeforeTurn, photoTurn, type Turn } from '../utils/orientation'
import { watchOrientation } from '../services/orientationService'
import { profilePixels } from '../utils/printProfiles'

/** Time for the camera to adjust its exposure to the flash. */
const FLASH_SETTLE_MS = 800

type Phase = 'ready' | 'shooting' | 'review' | 'composing' | 'result'

export function BoothPage() {
  const navigate = useNavigate()
  const [settings, settingsLoaded] = useSettingsLoaded()
  const event = useLiveQuery(
    async () => (settings.activeEventId ? ((await db.events.get(settings.activeEventId)) ?? null) : null),
    [settings.activeEventId],
  )
  const template = useLiveQuery(
    async () => (event?.templateId ? ((await db.templates.get(event.templateId)) ?? null) : null),
    [event?.templateId],
  )

  if (!settingsLoaded || event === undefined || template === undefined) {
    return <div className="grid min-h-dvh place-items-center bg-slate-950 text-slate-400">Loading…</div>
  }
  if (!event || !template || !template.slots.length) {
    return (
      <div className="grid min-h-dvh place-items-center bg-slate-950 p-6 text-center text-white">
        <div>
          <p className="text-2xl font-semibold">The booth isn't ready yet</p>
          <p className="mt-2 text-slate-400">
            {!event ? 'Choose an active event first.' : 'Assign a design with at least one photo slot to the active event.'}
          </p>
          <div className="mt-6 flex justify-center gap-2">
            <Button onClick={() => navigate('/')}>Back</Button>
            <Button variant="primary" onClick={() => navigate('/events')}>
              Go to events
            </Button>
          </div>
        </div>
      </div>
    )
  }
  return <Booth event={event} template={template} />
}

function Booth({ event, template }: { event: BoothEvent; template: Template }) {
  const navigate = useNavigate()
  const [settings] = useSettingsLoaded()
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const alive = useRef(true)
  const [cameraError, setCameraError] = useState<string>()
  const [cameras, setCameras] = useState<CameraInfo[]>([])
  const [phase, setPhase] = useState<Phase>('ready')
  const [session, setSession] = useState<Session>()
  const [shots, setShots] = useState<(CapturedPhoto | undefined)[]>([])
  const [retakes, setRetakes] = useState<number[]>([])
  const [current, setCurrent] = useState(0)
  const [count, setCount] = useState<number | null>(null)
  const [flash, setFlash] = useState(false)
  const [lit, setLit] = useState(false)
  const [output, setOutput] = useState<GeneratedOutput>()
  const [error, setError] = useState<string>()
  const [exitOpen, setExitOpen] = useState(false)
  const [videoSize, setVideoSize] = useState({ w: 0, h: 0 })
  const [viewSize, setViewSize] = useState({ w: window.innerWidth, h: window.innerHeight })
  useEffect(() => {
    const onResize = () => setViewSize({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const [stage, setStage] = useState('')
  const [turn, setTurn] = useState<Turn>(0)
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const orientation = useRef<ReturnType<typeof watchOrientation>>(undefined)
  useEffect(() => {
    const watcher = watchOrientation(() => settingsRef.current.screenDirection)
    orientation.current = watcher
    const timer = setInterval(() => setTurn(currentTurn()), 500)
    return () => {
      clearInterval(timer)
      watcher.stop()
    }
  }, [])
  /** How far photos must be turned right now to come out upright. */
  function currentTurn(): Turn {
    const { photoRotation, mirror: mirrored } = settingsRef.current
    if (photoRotation !== 'auto') return photoRotation
    const upright = orientation.current?.uprightAngle() ?? null
    if (upright === null) return 0
    const facing = streamRef.current?.getVideoTracks()[0]?.getSettings().facingMode
    return photoTurn(upright, orientation.current!.screenAngle(), !mirrored && facing !== 'environment')
  }
  const total = shotCount(template)
  const mirror = settings.mirror

  // ---- camera lifecycle --------------------------------------------------
  const openCamera = useCallback(async (deviceId?: string) => {
    stopStream(streamRef.current)
    streamRef.current = null
    setCameraError(undefined)
    try {
      const stream = await startCamera(deviceId)
      if (!alive.current) return stopStream(stream)
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play().catch(() => undefined)
      }
      setCameras(await listCameras())
    } catch (e) {
      setCameraError((e as Error).message)
    }
  }, [])

  /** Make sure the preview is really running; restart the camera if it has stalled. */
  async function ensureCamera(): Promise<boolean> {
    const isLive = () => streamRef.current?.getVideoTracks().some((t) => t.readyState === 'live') ?? false
    if (videoRef.current && isLive() && (await waitForFreshFrame(videoRef.current, 1500))) return true
    if (!alive.current) return false
    await openCamera(settings.preferredCameraId)
    return !!videoRef.current && isLive() && (await waitForFreshFrame(videoRef.current, 5000))
  }

  useEffect(() => {
    alive.current = true
    openCamera(settings.preferredCameraId)
    let wakeLock: WakeLockSentinel | undefined
    const keepAwake = () =>
      navigator.wakeLock?.request('screen').then((w) => (wakeLock = w)).catch(() => undefined)
    keepAwake()
    // The browser drops the wake lock and may pause the camera whenever the app is hidden (e.g. print dialog).
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      keepAwake()
      videoRef.current?.play().catch(() => undefined)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      alive.current = false
      stopStream(streamRef.current)
      wakeLock?.release().catch(() => undefined)
      if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined)
    }
    // Only on mount; camera switches call openCamera directly.
  }, [])

  // Re-attach the stream if the <video> element remounts between phases.
  useEffect(() => {
    if (videoRef.current && streamRef.current && videoRef.current.srcObject !== streamRef.current) {
      videoRef.current.srcObject = streamRef.current
      videoRef.current.play().catch(() => undefined)
    }
  })

  // ---- capture sequence --------------------------------------------------
  async function shoot(indices: number[], s: Session) {
    setPhase('shooting')
    setError(undefined)
    const saves: Promise<unknown>[] = []
    for (const [k, idx] of indices.entries()) {
      if (!alive.current) return
      setCurrent(idx)
      // Check before the countdown so a stalled camera recovers before guests pose.
      await ensureCamera()
      if (!alive.current) return
      for (let c = settings.countdownSeconds; c > 0; c--) {
        setCount(c)
        await wait(1000)
        if (!alive.current) return
      }
      setCount(null)
      setStage('Waiting for the camera…')
      try {
        if (!(await ensureCamera())) throw new CameraError('The camera stopped responding. Tap Take to try again.')
        if (!alive.current) return
        setStage('Taking the photo…')
        const useFlash = settingsRef.current.flash
        if (useFlash) {
          setLit(true)
          void setTorch(streamRef.current, true)
          await wait(FLASH_SETTLE_MS)
          if (!alive.current) return
        }
        const frame = captureFrame(videoRef.current!, mirror, currentTurn())
        if (useFlash) {
          setLit(false)
          void setTorch(streamRef.current, false)
        } else {
          setFlash(true)
          setTimeout(() => setFlash(false), 250)
        }
        const slot = template.slots.find((sl) => slotShot(template, sl) === idx) ?? template.slots[0]
        // Show the photo straight away and store it alongside, so storage never holds up the next shot.
        const save = savePhoto(s.id, slot.id, idx, frame)
        save.catch(() => undefined)
        saves.push(save)
        const saved: CapturedPhoto = { id: `${s.id}_${idx}`, sessionId: s.id, slotId: slot.id, sequenceNo: idx, capturedAt: Date.now(), ...frame }
        setShots((prev) => {
          const next = [...prev]
          next[idx] = saved
          return next
        })
      } catch (e) {
        setLit(false)
        void setTorch(streamRef.current, false)
        setError(describeError(e))
        setPhase('review')
        return
      }
      if (k < indices.length - 1) await wait(Math.max(800, settings.intervalSeconds * 1000))
    }
    await wait(600)
    setStage('Saving photos…')
    try {
      await Promise.all(saves)
    } catch (e) {
      setError(describeError(e))
      setPhase('review')
      return
    }
    if (!alive.current) return
    if (settings.guestPreview) setPhase('review')
    else await compose(s)
  }

  async function start() {
    document.documentElement
      .requestFullscreen?.()
      .then(() => orientation.current?.retry())
      .catch(() => undefined)
    try {
      const s = await createSession(event.id, template.id)
      setSession(s)
      setShots([])
      setRetakes(Array(total).fill(0))
      setOutput(undefined)
      await shoot(
        Array.from({ length: total }, (_, i) => i),
        s,
      )
    } catch (e) {
      setError(describeError(e))
      setPhase('ready')
    }
  }

  async function retake(idx: number) {
    if (!session) return
    setRetakes((r) => r.map((n, i) => (i === idx ? n + 1 : n)))
    await shoot([idx], session)
  }

  async function compose(s: Session = session!) {
    setPhase('composing')
    setError(undefined)
    try {
      const out = await finalizeSession(s, template)
      setOutput(out)
      setPhase('result')
      if (settings.autoPrintOnAccept) {
        const r = await sendOutput(
          out,
          s,
          template,
          settings,
          settings.stationEnabled ? 'laptop' : settings.defaultPrintMode,
          settings.defaultCopies,
          event.name,
        )
        setError(r.error ? `Automatic printing failed: ${r.error}` : r.note || undefined)
      }
    } catch (e) {
      setError(describeError(e))
      setPhase('review')
    }
  }

  function finish() {
    setSession(undefined)
    setShots([])
    setOutput(undefined)
    setPhase('ready')
  }

  async function exit() {
    if (session && phase !== 'result') {
      await db.sessions.update(session.id, { status: 'abandoned' })
    }
    navigate('/')
  }

  const photosBySlot = useMemo(() => mapShotsToSlots(template, shots.map((p) => p?.blob)), [template, shots])
  // Framing guide: the part of the camera image that lands in the current photo spot.
  const guide = useMemo(() => {
    const slot = template.slots.find((sl) => slotShot(template, sl) === current)
    if (!slot || slot.fitMode === 'contain') return null
    const { width: W, height: H } = profilePixels(template.profile)
    // The live image isn't turned on screen, so turn the guide instead.
    const aspect = (slot.width * W) / (slot.height * H)
    const focal = focalBeforeTurn(slot.cropX, slot.cropY, turn)
    return cropGuideRect(
      videoSize.w,
      videoSize.h,
      viewSize.w,
      viewSize.h,
      turn % 180 ? 1 / aspect : aspect,
      focal.x,
      focal.y,
    )
  }, [template, current, videoSize, viewSize, turn])

  const canRetake = (i: number) => settings.retakeLimit === 0 || (retakes[i] ?? 0) < settings.retakeLimit
  const showVideo = phase === 'ready' || phase === 'shooting'

  return (
    <div className="fixed inset-0 overflow-hidden bg-slate-950 text-white select-none">
      {/* live camera */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        onLoadedMetadata={(e) => setVideoSize({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
        onResize={(e) => setVideoSize({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })}
        className={`absolute inset-0 h-full w-full ${phase === 'shooting' ? 'object-contain' : 'object-cover'} transition-opacity ${showVideo ? 'opacity-100' : 'opacity-0'} ${phase === 'ready' ? 'brightness-50' : ''}`}
        style={{ transform: mirror ? 'scaleX(-1)' : undefined }}
      />
      {/* Screen flash. Very slightly see-through, so the browser keeps the covered camera image running. */}
      {lit && (
        <div data-flash className="pointer-events-none absolute inset-0 z-40" style={{ background: 'rgba(255,255,255,0.97)' }} />
      )}
      {flash && <div className="pointer-events-none absolute inset-0 z-40 bg-white" />}

      {/* exit */}
      <button
        className="absolute top-3 left-3 z-30 min-h-12 min-w-12 rounded-full bg-black/30 px-3 text-sm text-white/60"
        onClick={() => (settings.adminPin ? setExitOpen(true) : exit())}
        aria-label="Exit booth"
      >
        ✕ Exit
      </button>

      {phase === 'ready' && (
        <div className="relative z-10 flex h-full flex-col items-center justify-center gap-6 p-6 text-center">
          <p className="text-lg tracking-widest text-white/70 uppercase">{event.name}</p>
          <TemplatePreview template={template} maxPx={500} className="h-[34dvh] w-auto rounded-lg shadow-2xl" />
          {cameraError ? (
            <div className="max-w-md rounded-2xl bg-red-950/80 p-4">
              <p>{cameraError}</p>
              <Button className="mt-3" onClick={() => openCamera(settings.preferredCameraId)}>
                Retry
              </Button>
            </div>
          ) : (
            <button
              onClick={start}
              className="min-h-24 rounded-full bg-rose-600 px-16 text-4xl font-bold shadow-2xl shadow-rose-900/50 active:scale-95 active:bg-rose-700"
            >
              Tap to start
            </button>
          )}
          <p className="text-white/70">
            {total} photo{total === 1 ? '' : 's'} · {settings.countdownSeconds}-second countdown
          </p>
          <button
            type="button"
            aria-pressed={settings.flash}
            onClick={() => updateSettings({ flash: !settings.flash })}
            className={`min-h-12 rounded-full px-6 font-medium ${settings.flash ? 'bg-white text-slate-900' : 'bg-white/10 text-white'}`}
          >
            ⚡ Flash {settings.flash ? 'on' : 'off'}
          </button>
          {error && <p className="rounded-xl bg-red-950/80 px-4 py-2">{error}</p>}
          {cameras.length > 1 && (
            <select
              className="min-h-12 rounded-xl bg-white/10 px-3 text-white"
              value={settings.preferredCameraId ?? ''}
              onChange={async (e) => {
                await updateSettings({ preferredCameraId: e.target.value || undefined })
                openCamera(e.target.value || undefined)
              }}
            >
              <option value="" className="text-black">
                Default camera
              </option>
              {cameras.map((c) => (
                <option key={c.deviceId} value={c.deviceId} className="text-black">
                  {c.label}
                </option>
              ))}
            </select>
          )}
          {settings.privacyNotice && <p className="max-w-lg text-xs text-white/50">{settings.privacyNotice}</p>}
        </div>
      )}

      {phase === 'shooting' && (
        <>
          {guide && (
            <div
              className="pointer-events-none absolute z-10 rounded-lg border-4 border-white/90 transition-all duration-300"
              style={{
                left: guide.x,
                top: guide.y,
                width: guide.width,
                height: guide.height,
                boxShadow: '0 0 0 9999px rgba(2,6,23,0.6)',
              }}
            >
              <span className="absolute top-2 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-sm whitespace-nowrap">
                Only this area is printed
              </span>
            </div>
          )}
          <div className="absolute top-4 right-4 z-20 rounded-full bg-black/50 px-5 py-2 text-2xl font-semibold">
            {current + 1} of {total}
          </div>
          {count !== null && (
            <div className="absolute inset-0 z-20 grid place-items-center">
              <span key={count} className="animate-ping-once text-[28vmin] font-black drop-shadow-[0_4px_24px_rgba(0,0,0,0.6)]">
                {count}
              </span>
            </div>
          )}
          {count === null && !flash && (
            <div className="absolute inset-x-0 bottom-28 z-20 text-center text-3xl font-semibold drop-shadow">
              Smile!
              {/* Only fades in if a step takes unusually long, to show what it is waiting for. */}
              <p key={stage} className="animate-late mt-1 text-base font-normal text-white/80">
                {stage}
              </p>
            </div>
          )}
          <ThumbStrip shots={shots} total={total} current={current} />
        </>
      )}

      {phase === 'review' && (
        <div className="relative z-10 flex h-full flex-col gap-4 overflow-y-auto p-6 pt-20 lg:flex-row lg:items-center lg:justify-center">
          <TemplatePreview
            template={template}
            photos={photosBySlot}
            maxPx={900}
            className="mx-auto h-[55dvh] w-auto max-w-full shrink-0 rounded-lg shadow-2xl lg:mx-0 lg:h-[80dvh]"
          />
          <div className="flex flex-col gap-4 lg:w-96">
            <h2 className="text-3xl font-bold">How does it look?</h2>
            {error && <p className="rounded-xl bg-red-950/80 px-4 py-2">{error}</p>}
            <div className="grid grid-cols-3 gap-3">
              {Array.from({ length: total }, (_, i) => (
                <ShotTile key={i} photo={shots[i]} n={i + 1}>
                  <Button size="sm" className="w-full" disabled={!canRetake(i)} onClick={() => retake(i)}>
                    {shots[i] ? 'Retake' : 'Take'}
                  </Button>
                </ShotTile>
              ))}
            </div>
            <button
              className="min-h-20 rounded-2xl bg-rose-600 text-3xl font-bold active:bg-rose-700 disabled:opacity-50"
              disabled={shots.filter(Boolean).length < total}
              onClick={() => compose()}
            >
              Looks great!
            </button>
          </div>
        </div>
      )}

      {phase === 'composing' && (
        <div className="relative z-10 grid h-full place-items-center text-2xl">Creating your print…</div>
      )}

      {phase === 'result' && output && session && (
        <ResultView output={output}>
          {error && <p className="rounded-xl bg-red-950/80 px-4 py-2">{error}</p>}
          <PrintPanel output={output} session={session} template={template} eventName={event.name} dark />
          <div className="flex flex-wrap gap-2">
            {settings.guestPreview && (
              <Button size="lg" variant="ghost" className="!text-white/80 hover:!bg-white/10" onClick={() => setPhase('review')}>
                ← Retake
              </Button>
            )}
            <Button size="lg" onClick={finish}>
              Done — next guest
            </Button>
          </div>
        </ResultView>
      )}

      {exitOpen && <PinPad pin={settings.adminPin} onCancel={() => setExitOpen(false)} onSuccess={exit} />}
    </div>
  )
}

function ResultView({ output, children }: { output: GeneratedOutput; children: ReactNode }) {
  const url = useObjectUrl(output.blob)
  return (
    <div className="relative z-10 flex h-full flex-col items-center gap-6 overflow-y-auto p-6 pt-20 lg:flex-row lg:justify-center">
      {url && (
        <img
          src={url}
          alt="Your photo"
          className="max-h-[60dvh] max-w-full rounded-lg bg-white object-contain shadow-2xl lg:max-h-[85dvh] lg:max-w-[55vw]"
        />
      )}
      <div className="flex w-full max-w-md flex-col gap-4">
        <h2 className="text-3xl font-bold">Your photo is ready!</h2>
        {children}
      </div>
    </div>
  )
}

function ShotTile({ photo, n, children }: { photo?: CapturedPhoto; n: number; children?: ReactNode }) {
  const url = useObjectUrl(photo?.blob)
  return (
    <div className="space-y-2">
      <div className="relative grid aspect-[4/3] place-items-center overflow-hidden rounded-xl bg-white/10">
        {url ? <img src={url} alt={`Photo ${n}`} className="h-full w-full object-cover" /> : <span className="text-white/40">{n}</span>}
        <span className="absolute top-1 left-1 rounded bg-black/60 px-1.5 text-xs">{n}</span>
      </div>
      {children}
    </div>
  )
}

function ThumbStrip({ shots, total, current }: { shots: (CapturedPhoto | undefined)[]; total: number; current: number }) {
  return (
    <div className="absolute inset-x-0 bottom-4 z-20 flex justify-center gap-3">
      {Array.from({ length: total }, (_, i) => (
        <div key={i} className={`w-20 rounded-xl ${i === current ? 'ring-4 ring-rose-500' : ''}`}>
          <ShotTile photo={shots[i]} n={i + 1} />
        </div>
      ))}
    </div>
  )
}

function PinPad({ pin, onCancel, onSuccess }: { pin: string; onCancel: () => void; onSuccess: () => void }) {
  const [value, setValue] = useState('')
  const [wrong, setWrong] = useState(false)
  const press = (d: string) => {
    const v = (value + d).slice(0, 12)
    setValue(v)
    setWrong(false)
    if (v.length >= pin.length) {
      if (v === pin) onSuccess()
      else {
        setWrong(true)
        setValue('')
      }
    }
  }
  return (
    <div className="absolute inset-0 z-50 grid place-items-center bg-black/80 p-4">
      <div className="w-full max-w-xs rounded-2xl bg-white p-5 text-slate-900">
        <p className="text-center font-semibold">Operator PIN</p>
        <p className="my-3 text-center text-3xl tracking-[0.5em]">{'•'.repeat(value.length) || ' '}</p>
        {wrong && <p className="mb-2 text-center text-sm text-red-600">Incorrect PIN</p>}
        <div className="grid grid-cols-3 gap-2">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <Button key={d} size="lg" onClick={() => press(d)}>
              {d}
            </Button>
          ))}
          <Button size="lg" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button size="lg" onClick={() => press('0')}>
            0
          </Button>
          <Button size="lg" variant="ghost" onClick={() => setValue((v) => v.slice(0, -1))}>
            ⌫
          </Button>
        </div>
      </div>
    </div>
  )
}


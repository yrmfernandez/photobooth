export type Id = string

export type DesignMode = 'background' | 'overlay' | 'none'
export type FitMode = 'cover' | 'contain'
export type Units = 'in' | 'mm'

/** A print profile describes the physical output and its pixel resolution. */
export interface PrintProfile {
  key: string // preset key or 'custom'
  name: string
  widthIn: number
  heightIn: number
  dpi: number
}

/** Slot geometry is normalized (0–1) relative to the print canvas. */
export interface PhotoSlot {
  id: string
  x: number
  y: number
  width: number
  height: number
  rotation: number // degrees
  fitMode: FitMode
  /** Focal point for cropping, 0–1 in each axis (0.5 = centre). */
  cropX: number
  cropY: number
  zIndex: number
  /** Which capture (0-based) fills this slot; several slots can repeat one shot. Defaults to slot order. */
  photoIndex?: number
}

export interface Template {
  id: Id
  name: string
  designMode: DesignMode
  design?: Blob
  designWidth?: number
  designHeight?: number
  backgroundColor: string
  profile: PrintProfile
  slots: PhotoSlot[]
  createdAt: number
  updatedAt: number
}

export type EventStatus = 'active' | 'archived'

export interface BoothEvent {
  id: Id
  name: string
  eventDate: string // YYYY-MM-DD
  notes: string
  status: EventStatus
  templateId?: Id
  createdAt: number
}

export type SessionStatus = 'in_progress' | 'completed' | 'abandoned'
export type PrintStatus = 'none' | 'printed' | 'shared' | 'downloaded' | 'failed'

export interface Session {
  id: Id
  eventId: Id
  templateId: Id
  startedAt: number
  completedAt?: number
  status: SessionStatus
  printStatus: PrintStatus
  notes: string
}

export interface CapturedPhoto {
  id: Id
  sessionId: Id
  slotId: string
  sequenceNo: number
  blob: Blob
  width: number
  height: number
  capturedAt: number
}

export interface GeneratedOutput {
  id: Id
  sessionId: Id
  blob: Blob
  mimeType: string
  pixelWidth: number
  pixelHeight: number
  createdAt: number
}

export type PrintMode = 'print' | 'laptop' | 'share' | 'download'
export type PrintJobStatus = 'sent' | 'failed'

export interface PrintJob {
  id: Id
  outputId: Id
  sessionId: Id
  copies: number
  mode: PrintMode
  printerName: string
  status: PrintJobStatus
  errorMessage?: string
  createdAt: number
}

export type PrintFit = 'fill' | 'margin' | 'actual'

export type StripLayout = 'single' | 'two-up-4x6'

export interface AppSettings {
  id: 'app'
  activeEventId?: Id
  countdownSeconds: number
  intervalSeconds: number
  preferredCameraId?: string
  mirror: boolean
  /** Light the screen white (and the torch, if the camera has one) for each shot. */
  flash: boolean
  /** Which way the booth is drawn; auto follows how the tablet stands. */
  screenDirection: 'auto' | 'landscape' | 'portrait'
  /** Anticlockwise turn applied to photos; auto uses the tablet's tilt sensor. */
  photoRotation: 'auto' | 0 | 90 | 180 | 270
  retakeLimit: number // per shot; 0 = unlimited
  guestPreview: boolean
  autoPrintOnAccept: boolean
  /** 'auto' = pick the paper in the print dialog, 'design' = the design's own size, 'custom', or a PAPER_SIZES key. */
  paperSize: string
  customPaperWidthMm: number
  customPaperHeightMm: number
  /** fill = as large as fits the paper; margin = the same inside a 3 mm border, for printers that can't reach the edge; actual = the design's physical size, centred. */
  printFit: PrintFit
  defaultPrintMode: PrintMode
  /** Send prints to the Photobooth Printer program on a laptop instead of this tablet's print dialog. */
  stationEnabled: boolean
  stationAddress: string
  stationCode: string
  defaultCopies: number
  stripLayout: StripLayout
  outputFormat: 'image/jpeg' | 'image/png'
  jpegQuality: number
  adminPin: string
  privacyNotice: string
  printerName: string
}

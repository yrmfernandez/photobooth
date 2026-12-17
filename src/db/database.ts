import Dexie, { type EntityTable } from 'dexie'
import type {
  AppSettings,
  BoothEvent,
  CapturedPhoto,
  GeneratedOutput,
  PrintJob,
  Session,
  Template,
} from '../types'

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'app',
  countdownSeconds: 3,
  intervalSeconds: 2,
  mirror: true,
  flash: false,
  screenDirection: 'auto',
  photoRotation: 'auto',
  retakeLimit: 2,
  guestPreview: true,
  autoPrintOnAccept: false,
  paperSize: 'auto',
  customPaperWidthMm: 102,
  customPaperHeightMm: 152,
  printFit: 'fill',
  defaultPrintMode: 'print',
  stationEnabled: false,
  stationAddress: '192.168.137.1',
  stationCode: '',
  defaultCopies: 1,
  stripLayout: 'single',
  outputFormat: 'image/jpeg',
  jpegQuality: 0.95,
  adminPin: '',
  privacyNotice: 'Your photos are saved only on this device and are not uploaded anywhere.',
  printerName: '',
}

class PhotoboothDB extends Dexie {
  events!: EntityTable<BoothEvent, 'id'>
  templates!: EntityTable<Template, 'id'>
  sessions!: EntityTable<Session, 'id'>
  photos!: EntityTable<CapturedPhoto, 'id'>
  outputs!: EntityTable<GeneratedOutput, 'id'>
  printJobs!: EntityTable<PrintJob, 'id'>
  settings!: EntityTable<AppSettings, 'id'>

  constructor() {
    super('photobooth')
    this.version(1).stores({
      events: 'id, status, eventDate, createdAt',
      templates: 'id, name, updatedAt',
      sessions: 'id, eventId, templateId, startedAt, status',
      photos: 'id, sessionId, [sessionId+sequenceNo]',
      outputs: 'id, sessionId, createdAt',
      printJobs: 'id, outputId, sessionId, createdAt',
      settings: 'id',
    })
  }
}

export const db = new PhotoboothDB()

export async function getSettings(): Promise<AppSettings> {
  const s = await db.settings.get('app')
  return { ...DEFAULT_SETTINGS, ...s }
}

export async function updateSettings(patch: Partial<AppSettings>): Promise<void> {
  const current = await getSettings()
  await db.settings.put({ ...current, ...patch, id: 'app' })
}

/** Delete a session together with its photos, outputs and print jobs. */
export async function deleteSessionCascade(sessionId: string): Promise<void> {
  await db.transaction('rw', [db.sessions, db.photos, db.outputs, db.printJobs], async () => {
    await db.photos.where('sessionId').equals(sessionId).delete()
    await db.outputs.where('sessionId').equals(sessionId).delete()
    await db.printJobs.where('sessionId').equals(sessionId).delete()
    await db.sessions.delete(sessionId)
  })
}

export async function deleteEventCascade(eventId: string): Promise<void> {
  const sessions = await db.sessions.where('eventId').equals(eventId).primaryKeys()
  for (const id of sessions) await deleteSessionCascade(id)
  await db.events.delete(eventId)
  const s = await getSettings()
  if (s.activeEventId === eventId) await updateSettings({ activeEventId: undefined })
}

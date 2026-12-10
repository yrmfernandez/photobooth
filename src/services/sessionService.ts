import { db, getSettings } from '../db/database'
import type { CapturedPhoto, GeneratedOutput, Session, Template } from '../types'
import { uid } from '../utils/misc'
import { composeToBlob } from './compositionService'
import { mapShotsToSlots } from '../utils/shots'

export async function createSession(eventId: string, templateId: string): Promise<Session> {
  const session: Session = {
    id: uid(),
    eventId,
    templateId,
    startedAt: Date.now(),
    status: 'in_progress',
    printStatus: 'none',
    notes: '',
  }
  await db.sessions.add(session)
  return session
}

/** Save (or replace, for retakes) the original photo for a slot. Originals are kept. */
export async function savePhoto(
  sessionId: string,
  slotId: string,
  sequenceNo: number,
  photo: { blob: Blob; width: number; height: number },
): Promise<CapturedPhoto> {
  const existing = await db.photos.where('[sessionId+sequenceNo]').equals([sessionId, sequenceNo]).first()
  const record: CapturedPhoto = {
    id: existing?.id ?? uid(),
    sessionId,
    slotId,
    sequenceNo,
    blob: photo.blob,
    width: photo.width,
    height: photo.height,
    capturedAt: Date.now(),
  }
  await db.photos.put(record)
  return record
}

/** Original photos for a session, mapped onto every slot that shows each shot. */
export async function photosBySlot(sessionId: string, template: Template): Promise<Record<string, Blob>> {
  const photos = await db.photos.where('sessionId').equals(sessionId).toArray()
  const byShot: Blob[] = []
  for (const p of photos) byShot[p.sequenceNo] = p.blob
  return mapShotsToSlots(template, byShot)
}

/** Compose the final print image from stored originals and store it as the session output. */
export async function finalizeSession(session: Session, template: Template): Promise<GeneratedOutput> {
  const settings = await getSettings()
  const photos = await photosBySlot(session.id, template)
  const { blob, width, height } = await composeToBlob(template, photos, {
    mimeType: settings.outputFormat,
    quality: settings.jpegQuality,
  })
  const output: GeneratedOutput = {
    id: uid(),
    sessionId: session.id,
    blob,
    mimeType: blob.type || settings.outputFormat,
    pixelWidth: width,
    pixelHeight: height,
    createdAt: Date.now(),
  }
  await db.transaction('rw', [db.outputs, db.sessions], async () => {
    // Keep only the latest output per session; originals stay intact for regeneration.
    await db.outputs.where('sessionId').equals(session.id).delete()
    await db.outputs.add(output)
    await db.sessions.update(session.id, { status: 'completed', completedAt: Date.now(), templateId: template.id })
  })
  return output
}

export async function latestOutput(sessionId: string): Promise<GeneratedOutput | undefined> {
  const outs = await db.outputs.where('sessionId').equals(sessionId).sortBy('createdAt')
  return outs.at(-1)
}

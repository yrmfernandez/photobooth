import JSZip from 'jszip'
import { db } from '../db/database'
import type { BoothEvent, CapturedPhoto, GeneratedOutput, PrintJob, Session, Template } from '../types'

const FORMAT = 'photobooth-backup'
const VERSION = 1

type WithoutBlob<T> = Omit<T, 'blob' | 'design'> & { file?: string }

interface Manifest {
  format: typeof FORMAT
  version: number
  exportedAt: number
  events: BoothEvent[]
  templates: WithoutBlob<Template>[]
  sessions: Session[]
  photos: WithoutBlob<CapturedPhoto>[]
  outputs: WithoutBlob<GeneratedOutput>[]
  printJobs: PrintJob[]
}

function ext(type: string) {
  return type === 'image/png' ? 'png' : 'jpg'
}

/** Export one event (or all events if eventId is omitted) as a ZIP. */
export async function exportBackup(eventId?: string, onProgress?: (msg: string) => void): Promise<Blob> {
  const zip = new JSZip()
  const events = eventId ? [await db.events.get(eventId)].filter(Boolean) as BoothEvent[] : await db.events.toArray()
  const eventIds = new Set(events.map((e) => e.id))
  const sessions = (await db.sessions.toArray()).filter((s) => eventIds.has(s.eventId))
  const sessionIds = sessions.map((s) => s.id)
  const templateIds = new Set<string>([
    ...events.map((e) => e.templateId).filter(Boolean) as string[],
    ...sessions.map((s) => s.templateId),
  ])
  const templates = eventId
    ? ((await db.templates.bulkGet([...templateIds])).filter(Boolean) as Template[])
    : await db.templates.toArray()
  const photos = await db.photos.where('sessionId').anyOf(sessionIds).toArray()
  const outputs = await db.outputs.where('sessionId').anyOf(sessionIds).toArray()
  const printJobs = await db.printJobs.where('sessionId').anyOf(sessionIds).toArray()

  const manifest: Manifest = {
    format: FORMAT,
    version: VERSION,
    exportedAt: Date.now(),
    events,
    templates: templates.map(({ design, ...t }) => {
      if (!design) return t
      const file = `templates/${t.id}.${ext(design.type)}`
      zip.file(file, design)
      return { ...t, file }
    }),
    sessions,
    photos: photos.map(({ blob, ...p }) => {
      const file = `photos/${p.sessionId}/${p.sequenceNo}_${p.id}.jpg`
      zip.file(file, blob)
      return { ...p, file }
    }),
    outputs: outputs.map(({ blob, ...o }) => {
      const file = `outputs/${o.sessionId}_${o.id}.${ext(o.mimeType)}`
      zip.file(file, blob)
      return { ...o, file }
    }),
    printJobs,
  }
  zip.file('manifest.json', JSON.stringify(manifest, null, 2))
  onProgress?.('Compressing…')
  // Photos are already compressed; STORE keeps export fast on tablets.
  return zip.generateAsync({ type: 'blob', compression: 'STORE' })
}

export interface ImportResult {
  added: Record<string, number>
  skipped: Record<string, number>
}

/** Import a backup ZIP. Records whose IDs already exist are skipped, never overwritten. */
export async function importBackup(file: Blob): Promise<ImportResult> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(file)
  } catch {
    throw new Error('This file is not a valid backup ZIP.')
  }
  const manifestFile = zip.file('manifest.json')
  if (!manifestFile) throw new Error('This ZIP does not contain a photobooth backup (manifest.json missing).')
  let manifest: Manifest
  try {
    manifest = JSON.parse(await manifestFile.async('string'))
  } catch {
    throw new Error('The backup manifest is damaged.')
  }
  if (manifest.format !== FORMAT || typeof manifest.version !== 'number' || manifest.version > VERSION) {
    throw new Error('This backup was made by an unsupported version of the app.')
  }

  const readBlob = async (path: string | undefined, type: string): Promise<Blob | undefined> => {
    if (!path) return undefined
    const f = zip.file(path)
    if (!f) return undefined
    const data = await f.async('uint8array')
    return new Blob([data as BlobPart], { type })
  }

  const result: ImportResult = { added: {}, skipped: {} }
  const tally = (table: string, added: boolean) => {
    const bucket = added ? result.added : result.skipped
    bucket[table] = (bucket[table] ?? 0) + 1
  }

  async function addAll<T extends { id: string }>(
    tableName: string,
    table: { get(id: string): Promise<unknown>; add(item: never): Promise<unknown> },
    items: unknown[] | undefined,
    hydrate: (item: never) => Promise<T | null>,
  ) {
    for (const raw of items ?? []) {
      const item = raw as { id?: unknown }
      if (typeof item?.id !== 'string') continue
      if (await table.get(item.id)) {
        tally(tableName, false)
        continue
      }
      const full = await hydrate(raw as never)
      if (!full) {
        tally(tableName, false)
        continue
      }
      await table.add(full as never)
      tally(tableName, true)
    }
  }

  await addAll('templates', db.templates, manifest.templates, async (t: WithoutBlob<Template>) => {
    const { file, ...rest } = t
    const design = await readBlob(file, file?.endsWith('.png') ? 'image/png' : 'image/jpeg')
    return { ...rest, design } as Template
  })
  await addAll('events', db.events, manifest.events, async (e: BoothEvent) => e)
  await addAll('sessions', db.sessions, manifest.sessions, async (s: Session) => s)
  await addAll('photos', db.photos, manifest.photos, async (p: WithoutBlob<CapturedPhoto>) => {
    const { file, ...rest } = p
    const blob = await readBlob(file, 'image/jpeg')
    return blob ? ({ ...rest, blob } as CapturedPhoto) : null
  })
  await addAll('outputs', db.outputs, manifest.outputs, async (o: WithoutBlob<GeneratedOutput>) => {
    const { file, ...rest } = o
    const blob = await readBlob(file, o.mimeType)
    return blob ? ({ ...rest, blob } as GeneratedOutput) : null
  })
  await addAll('printJobs', db.printJobs, manifest.printJobs, async (j: PrintJob) => j)
  return result
}

import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { db, deleteEventCascade, updateSettings } from '../db/database'
import { useSettings } from '../db/hooks'
import { Alert, Button, Card, EmptyState, Field, inputClass, Modal, PageHeader } from '../components/ui'
import { exportBackup } from '../services/backupService'
import { downloadBlob } from '../services/printService'
import type { BoothEvent } from '../types'
import { describeError, safeFileName, todayIso, uid } from '../utils/misc'
import { shotCount } from '../utils/shots'

function emptyEvent(): BoothEvent {
  return { id: uid(), name: '', eventDate: todayIso(), notes: '', status: 'active', createdAt: Date.now() }
}

export function EventsPage() {
  const settings = useSettings()
  const [showArchived, setShowArchived] = useState(false)
  const [editing, setEditing] = useState<BoothEvent>()
  const [error, setError] = useState<string>()
  const events = useLiveQuery(() => db.events.orderBy('eventDate').reverse().toArray(), [])
  const templates = useLiveQuery(() => db.templates.orderBy('name').toArray(), [])
  const sessionCounts = useLiveQuery(async () => {
    const counts: Record<string, number> = {}
    await db.sessions.each((s) => (counts[s.eventId] = (counts[s.eventId] ?? 0) + 1))
    return counts
  }, [])

  const visible = (events ?? []).filter((e) => (showArchived ? true : e.status === 'active'))

  async function save() {
    if (!editing) return
    if (!editing.name.trim()) return setError('Please enter an event name.')
    await db.events.put({ ...editing, name: editing.name.trim() })
    if (!settings.activeEventId) await updateSettings({ activeEventId: editing.id })
    setEditing(undefined)
    setError(undefined)
  }

  async function remove(e: BoothEvent) {
    const n = sessionCounts?.[e.id] ?? 0
    const msg = n
      ? `Delete "${e.name}" and its ${n} session(s), including all photos? This cannot be undone. Consider exporting a backup first.`
      : `Delete "${e.name}"?`
    if (confirm(msg)) await deleteEventCascade(e.id)
  }

  async function backup(e: BoothEvent) {
    try {
      const blob = await exportBackup(e.id)
      downloadBlob(blob, `${safeFileName(e.name)}_${e.eventDate}_backup.zip`)
    } catch (err) {
      alert(describeError(err))
    }
  }

  return (
    <div>
      <PageHeader
        title="Events"
        actions={
          <>
            <Button variant="ghost" onClick={() => setShowArchived((v) => !v)}>
              {showArchived ? 'Hide archived' : 'Show archived'}
            </Button>
            <Button variant="primary" onClick={() => setEditing(emptyEvent())}>
              + New event
            </Button>
          </>
        }
      />
      {events && !visible.length && (
        <EmptyState title="No events yet">
          <p>Create an event, then assign a design to it.</p>
        </EmptyState>
      )}
      <div className="space-y-3">
        {visible.map((e) => {
          const tpl = templates?.find((t) => t.id === e.templateId)
          const active = settings.activeEventId === e.id
          return (
            <Card key={e.id} className={active ? 'ring-2 ring-rose-500' : ''}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-lg font-semibold">
                    {e.name}{' '}
                    {active && <span className="ml-1 rounded-full bg-rose-100 px-2 py-0.5 text-xs text-rose-700">Active</span>}
                    {e.status === 'archived' && (
                      <span className="ml-1 rounded-full bg-slate-200 px-2 py-0.5 text-xs text-slate-600">Archived</span>
                    )}
                  </h3>
                  <p className="text-sm text-slate-500">
                    {e.eventDate} · {sessionCounts?.[e.id] ?? 0} session(s) · Design:{' '}
                    {tpl ? tpl.name : <span className="text-amber-700">none assigned</span>}
                  </p>
                  {e.notes && <p className="mt-1 text-sm text-slate-600">{e.notes}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {!active && e.status === 'active' && (
                    <Button size="sm" variant="primary" onClick={() => updateSettings({ activeEventId: e.id })}>
                      Make active
                    </Button>
                  )}
                  <Button size="sm" onClick={() => setEditing(e)}>
                    Edit
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => backup(e)}>
                    Backup
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      const status = e.status === 'active' ? 'archived' : 'active'
                      await db.events.update(e.id, { status })
                      if (status === 'archived' && active) await updateSettings({ activeEventId: undefined })
                    }}
                  >
                    {e.status === 'active' ? 'Archive' : 'Unarchive'}
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => remove(e)}>
                    Delete
                  </Button>
                </div>
              </div>
            </Card>
          )
        })}
      </div>

      <Modal
        open={!!editing}
        onClose={() => {
          setEditing(undefined)
          setError(undefined)
        }}
        title={events?.some((e) => e.id === editing?.id) ? 'Edit event' : 'New event'}
        footer={
          <>
            <Button onClick={() => setEditing(undefined)}>Cancel</Button>
            <Button variant="primary" onClick={save}>
              Save
            </Button>
          </>
        }
      >
        {editing && (
          <div className="space-y-3">
            {error && <Alert kind="error">{error}</Alert>}
            <Field label="Event name">
              <input
                autoFocus
                className={inputClass}
                value={editing.name}
                placeholder="e.g. Santos–Reyes Wedding"
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              />
            </Field>
            <Field label="Date">
              <input
                type="date"
                className={inputClass}
                value={editing.eventDate}
                onChange={(e) => setEditing({ ...editing, eventDate: e.target.value })}
              />
            </Field>
            <Field
              label="Design"
              hint={
                templates && !templates.length ? (
                  <>
                    No designs yet — <Link className="underline" to="/templates/new">create one</Link>.
                  </>
                ) : undefined
              }
            >
              <select
                className={inputClass}
                value={editing.templateId ?? ''}
                onChange={(e) => setEditing({ ...editing, templateId: e.target.value || undefined })}
              >
                <option value="">— Choose a design —</option>
                {templates?.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({shotCount(t)} photo{shotCount(t) === 1 ? '' : 's'})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Notes (optional)">
              <textarea
                className={`${inputClass} min-h-24 py-2`}
                value={editing.notes}
                onChange={(e) => setEditing({ ...editing, notes: e.target.value })}
              />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  )
}

import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { db, deleteSessionCascade } from '../db/database'
import { useObjectUrl } from '../db/hooks'
import { OutputThumb } from '../components/OutputThumb'
import { PrintPanel } from '../components/PrintPanel'
import { Alert, Button, Card, EmptyState, inputClass, Modal, PageHeader } from '../components/ui'
import { finalizeSession } from '../services/sessionService'
import type { CapturedPhoto, Session } from '../types'
import { describeError, formatDateTime } from '../utils/misc'

const statusStyle: Record<string, string> = {
  printed: 'bg-emerald-100 text-emerald-800',
  shared: 'bg-sky-100 text-sky-800',
  downloaded: 'bg-sky-100 text-sky-800',
  failed: 'bg-red-100 text-red-800',
  none: 'bg-slate-100 text-slate-600',
}

export function SessionHistoryPage() {
  const [params, setParams] = useSearchParams()
  const [eventFilter, setEventFilter] = useState('')
  const [showIncomplete, setShowIncomplete] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const events = useLiveQuery(() => db.events.orderBy('eventDate').reverse().toArray(), [])
  const sessions = useLiveQuery(
    () =>
      db.sessions
        .orderBy('startedAt')
        .reverse()
        .filter((s) => (!eventFilter || s.eventId === eventFilter) && (showIncomplete || s.status === 'completed'))
        .toArray(),
    [eventFilter, showIncomplete],
  )
  const openId = params.get('session')
  const eventName = (id: string) => events?.find((e) => e.id === id)?.name ?? 'Deleted event'

  async function deleteSelected() {
    if (!selected.size) return
    if (!confirm(`Delete ${selected.size} session(s) including original photos? This cannot be undone.`)) return
    for (const id of selected) await deleteSessionCascade(id)
    setSelected(new Set())
  }

  return (
    <div>
      <PageHeader
        title="Session history"
        actions={
          selected.size > 0 && (
            <Button variant="danger" onClick={deleteSelected}>
              Delete {selected.size} selected
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <select className={`${inputClass} !w-auto`} value={eventFilter} onChange={(e) => setEventFilter(e.target.value)}>
          <option value="">All events</option>
          {events?.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name} ({e.eventDate})
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            className="h-5 w-5 accent-rose-600"
            checked={showIncomplete}
            onChange={(e) => setShowIncomplete(e.target.checked)}
          />
          Include unfinished sessions
        </label>
        <span className="text-sm text-slate-500">{sessions?.length ?? 0} session(s)</span>
      </div>

      {sessions && !sessions.length && <EmptyState title="No sessions yet" />}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {sessions?.map((s) => (
          <Card key={s.id} className="relative !p-2">
            <input
              type="checkbox"
              aria-label="Select session"
              className="absolute top-3 left-3 z-10 h-6 w-6 accent-rose-600"
              checked={selected.has(s.id)}
              onChange={(e) => {
                const next = new Set(selected)
                if (e.target.checked) next.add(s.id)
                else next.delete(s.id)
                setSelected(next)
              }}
            />
            <button className="block w-full text-left" onClick={() => setParams({ session: s.id })}>
              <OutputThumb sessionId={s.id} />
              <p className="mt-2 truncate text-sm font-medium">{eventName(s.eventId)}</p>
              <p className="text-xs text-slate-500">{formatDateTime(s.startedAt)}</p>
              <div className="mt-1 flex flex-wrap gap-1">
                <span className={`rounded-full px-2 py-0.5 text-xs ${statusStyle[s.printStatus]}`}>{s.printStatus === 'none' ? 'not printed' : s.printStatus}</span>
                {s.status !== 'completed' && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{s.status.replace('_', ' ')}</span>
                )}
              </div>
            </button>
          </Card>
        ))}
      </div>

      {openId && <SessionDetail sessionId={openId} eventName={eventName} onClose={() => setParams({})} />}
    </div>
  )
}

function SessionDetail({
  sessionId,
  eventName,
  onClose,
}: {
  sessionId: string
  eventName: (id: string) => string
  onClose: () => void
}) {
  const session = useLiveQuery(() => db.sessions.get(sessionId), [sessionId])
  const output = useLiveQuery(() => db.outputs.where('sessionId').equals(sessionId).last(), [sessionId])
  const photos = useLiveQuery(() => db.photos.where('sessionId').equals(sessionId).sortBy('sequenceNo'), [sessionId])
  const jobs = useLiveQuery(() => db.printJobs.where('sessionId').equals(sessionId).reverse().sortBy('createdAt'), [sessionId])
  const template = useLiveQuery(async () => (session ? db.templates.get(session.templateId) : undefined), [session?.templateId])
  const url = useObjectUrl(output?.blob)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string }>()

  async function recompose(s: Session) {
    if (!template) return
    try {
      await finalizeSession(s, template)
      setMsg({ kind: 'ok', text: 'Output regenerated from the original photos using the current design.' })
    } catch (e) {
      setMsg({ kind: 'error', text: describeError(e) })
    }
  }

  return (
    <Modal open onClose={onClose} title={session ? `${eventName(session.eventId)} · ${formatDateTime(session.startedAt)}` : 'Session'} wide>
      {session && (
        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div>
            {url ? (
              <img src={url} alt="Output" className="mx-auto max-h-[60dvh] rounded-lg bg-slate-100 object-contain shadow" />
            ) : (
              <EmptyState title="No final output">This session was not completed.</EmptyState>
            )}
            <h3 className="mt-4 mb-2 text-sm font-semibold text-slate-600">Original photos</h3>
            <div className="grid grid-cols-4 gap-2">
              {photos?.map((p) => <PhotoThumb key={p.id} photo={p} />)}
              {!photos?.length && <p className="col-span-4 text-sm text-slate-500">None</p>}
            </div>
          </div>
          <div className="space-y-4">
            {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
            {output && <PrintPanel output={output} session={session} template={template} eventName={eventName(session.eventId)} />}
            <div className="flex flex-wrap gap-2">
              {template && photos && photos.length > 0 && (
                <Button onClick={() => recompose(session)}>Re-create with current design</Button>
              )}
              <Button
                variant="danger"
                onClick={async () => {
                  if (confirm('Delete this session and its original photos?')) {
                    await deleteSessionCascade(session.id)
                    onClose()
                  }
                }}
              >
                Delete session
              </Button>
            </div>
            {!template && <Alert kind="info">The design used for this session was deleted, so it can't be re-created.</Alert>}
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-slate-700">Notes</span>
              <textarea
                className={`${inputClass} min-h-20 py-2`}
                defaultValue={session.notes}
                onBlur={(e) => db.sessions.update(session.id, { notes: e.target.value })}
              />
            </label>
            <div>
              <h3 className="mb-1 text-sm font-semibold text-slate-600">Print history</h3>
              {jobs?.length ? (
                <ul className="space-y-1 text-sm">
                  {jobs.map((j) => (
                    <li key={j.id} className={j.status === 'failed' ? 'text-red-700' : 'text-slate-600'}>
                      {formatDateTime(j.createdAt)} · {j.mode} × {j.copies} · {j.status}
                      {j.errorMessage ? ` — ${j.errorMessage}` : ''}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-slate-500">Not printed yet.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}

function PhotoThumb({ photo }: { photo: CapturedPhoto }) {
  const url = useObjectUrl(photo.blob)
  return (
    <a href={url} target="_blank" rel="noreferrer" className="block aspect-square overflow-hidden rounded-lg bg-slate-200">
      {url && <img src={url} alt={`Photo ${photo.sequenceNo + 1}`} className="h-full w-full object-cover" />}
    </a>
  )
}

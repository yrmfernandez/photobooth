import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { db } from '../db/database'
import { useActiveEvent } from '../db/hooks'
import { TemplatePreview } from '../components/TemplatePreview'
import { PrintModeSwitch } from '../components/PrintOptions'
import { OutputThumb } from '../components/OutputThumb'
import { Alert, Button, Card, PageHeader } from '../components/ui'
import { getStorageInfo, type StorageInfo } from '../services/storageService'
import { formatBytes, formatDateTime } from '../utils/misc'
import { shotCount } from '../utils/shots'

export function DashboardPage() {
  const navigate = useNavigate()
  const event = useActiveEvent()
  const template = useLiveQuery(
    async () => (event?.templateId ? db.templates.get(event.templateId) : undefined),
    [event?.templateId],
  )
  const counts = useLiveQuery(async () => ({ events: await db.events.count(), templates: await db.templates.count() }), [])
  const recent = useLiveQuery(
    () => db.sessions.orderBy('startedAt').reverse().filter((s) => s.status === 'completed').limit(8).toArray(),
    [],
  )
  const [storage, setStorage] = useState<StorageInfo>()
  useEffect(() => {
    getStorageInfo().then(setStorage)
  }, [recent?.length])

  const ready = !!event && !!template && template.slots.length > 0

  return (
    <div className="space-y-4">
      <PageHeader title="Dashboard" />

      {storage?.low && (
        <Alert kind="warn">
          Storage is getting low ({formatBytes(storage.quota - storage.usage)} free). Export a backup and delete old
          sessions in <Link className="underline" to="/history">History</Link>.
        </Alert>
      )}

      <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card>
          <h2 className="mb-1 text-sm font-medium tracking-wide text-slate-500 uppercase">Active event</h2>
          {event ? (
            <div className="flex flex-wrap gap-4">
              {template && <TemplatePreview template={template} maxPx={360} className="w-36 shrink-0 self-start rounded-lg" />}
              <div className="min-w-0 flex-1">
                <p className="text-2xl font-semibold">{event.name}</p>
                <p className="text-slate-500">{event.eventDate}</p>
                <p className="mt-1 text-sm text-slate-600">
                  {template ? `Design: ${template.name} · ${shotCount(template)} photo(s)` : 'No design assigned yet.'}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button variant="primary" size="lg" disabled={!ready} onClick={() => navigate('/booth')}>
                    ◉ Start booth
                  </Button>
                  {!template && <Button onClick={() => navigate('/events')}>Assign design</Button>}
                </div>
                <div className="mt-4 max-w-xs">
                  <p className="mb-1 text-sm font-medium text-slate-700">Printing</p>
                  <PrintModeSwitch />
                </div>
              </div>
            </div>
          ) : (
            <div>
              <p className="text-slate-600">No active event.</p>
              <Button className="mt-3" variant="primary" onClick={() => navigate('/events')}>
                Choose or create an event
              </Button>
            </div>
          )}
        </Card>

        <Card>
          <h2 className="mb-3 text-sm font-medium tracking-wide text-slate-500 uppercase">Setup checklist</h2>
          <ol className="space-y-2 text-sm">
            <Check done={!!counts?.templates}>
              <Link to="/templates/new" className="underline">Upload a design</Link> and place photo slots
            </Check>
            <Check done={!!counts?.events}>
              <Link to="/events" className="underline">Create an event</Link>
            </Check>
            <Check done={!!template}>Assign the design to the active event</Check>
            <Check done={!!recent?.length}>Run a test session and print it</Check>
          </ol>
          {storage?.supported && (
            <div className="mt-4">
              <div className="mb-1 flex justify-between text-xs text-slate-500">
                <span>Storage used</span>
                <span>
                  {formatBytes(storage.usage)} / {formatBytes(storage.quota)}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-200">
                <div
                  className={`h-full ${storage.low ? 'bg-amber-500' : 'bg-emerald-500'}`}
                  style={{ width: `${Math.min(100, (storage.usage / Math.max(1, storage.quota)) * 100)}%` }}
                />
              </div>
            </div>
          )}
        </Card>
      </div>

      <Card>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-medium tracking-wide text-slate-500 uppercase">Recent sessions</h2>
          <Link to="/history" className="text-sm text-rose-600">
            View all →
          </Link>
        </div>
        {recent?.length ? (
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-8">
            {recent.map((s) => (
              <Link key={s.id} to={`/history?session=${s.id}`} className="block">
                <OutputThumb sessionId={s.id} />
                <p className="mt-1 truncate text-xs text-slate-500">{formatDateTime(s.startedAt)}</p>
              </Link>
            ))}
          </div>
        ) : (
          <p className="text-sm text-slate-500">No sessions yet.</p>
        )}
      </Card>
    </div>
  )
}

function Check({ done, children }: { done: boolean; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-xs ${done ? 'bg-emerald-500 text-white' : 'border border-slate-300'}`}>
        {done ? '✓' : ''}
      </span>
      <span className={done ? 'text-slate-500' : 'text-slate-800'}>{children}</span>
    </li>
  )
}

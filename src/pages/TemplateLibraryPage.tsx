import { useLiveQuery } from 'dexie-react-hooks'
import { Link, useNavigate } from 'react-router-dom'
import { db } from '../db/database'
import { TemplatePreview } from '../components/TemplatePreview'
import { Button, Card, EmptyState, PageHeader } from '../components/ui'
import { formatProfile } from '../utils/printProfiles'
import { uid } from '../utils/misc'
import type { Template } from '../types'
import { shotCount } from '../utils/shots'

export function TemplateLibraryPage() {
  const navigate = useNavigate()
  const templates = useLiveQuery(() => db.templates.orderBy('updatedAt').reverse().toArray(), [])
  const events = useLiveQuery(() => db.events.toArray(), [])

  async function duplicate(t: Template) {
    const copy: Template = { ...t, id: uid(), name: `${t.name} (copy)`, createdAt: Date.now(), updatedAt: Date.now() }
    await db.templates.add(copy)
  }

  async function remove(t: Template) {
    const users = (events ?? []).filter((e) => e.templateId === t.id)
    const msg = users.length
      ? `"${t.name}" is used by ${users.length} event(s): ${users.map((e) => e.name).join(', ')}. Delete anyway? Those events will need a new design. Saved sessions keep their photos.`
      : `Delete "${t.name}"? Saved sessions keep their photos and outputs.`
    if (!confirm(msg)) return
    await db.transaction('rw', db.templates, db.events, async () => {
      await db.templates.delete(t.id)
      for (const e of users) await db.events.update(e.id, { templateId: undefined })
    })
  }

  return (
    <div>
      <PageHeader
        title="Designs"
        subtitle="Upload a finished PNG/JPG design and configure where photos go."
        actions={
          <Button variant="primary" onClick={() => navigate('/templates/new')}>
            + New design
          </Button>
        }
      />
      {templates && !templates.length && (
        <EmptyState title="No designs yet">
          <p>Create one from a PNG frame or JPG background exported from your design tool.</p>
        </EmptyState>
      )}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
        {templates?.map((t) => (
          <Card key={t.id} className="flex flex-col">
            <Link to={`/templates/${t.id}`} className="block">
              <TemplatePreview template={t} maxPx={400} className="mx-auto max-h-64 rounded-lg" />
            </Link>
            <h3 className="mt-3 truncate font-semibold">{t.name}</h3>
            <p className="text-xs text-slate-500">{formatProfile(t.profile)}</p>
            <p className="text-xs text-slate-500">
              {shotCount(t)} photo{shotCount(t) === 1 ? '' : 's'}
              {t.slots.length !== shotCount(t) ? ` in ${t.slots.length} spots` : ''} ·{' '}
              {t.designMode === 'overlay' ? 'overlay frame' : t.designMode === 'background' ? 'background' : 'no design'}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => navigate(`/templates/${t.id}`)}>
                Edit
              </Button>
              <Button size="sm" variant="ghost" onClick={() => duplicate(t)}>
                Duplicate
              </Button>
              <Button size="sm" variant="danger" onClick={() => remove(t)}>
                Delete
              </Button>
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}

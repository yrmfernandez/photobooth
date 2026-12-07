import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/database'
import { useObjectUrl } from '../db/hooks'

export function OutputThumb({ sessionId, className = '' }: { sessionId: string; className?: string }) {
  const output = useLiveQuery(() => db.outputs.where('sessionId').equals(sessionId).last(), [sessionId])
  const url = useObjectUrl(output?.blob)
  return (
    <div className={`grid aspect-square place-items-center overflow-hidden rounded-lg bg-slate-200 ${className}`}>
      {url ? (
        <img src={url} alt="Session output" className="h-full w-full object-contain" loading="lazy" />
      ) : (
        <span className="text-xs text-slate-400">No output</span>
      )}
    </div>
  )
}

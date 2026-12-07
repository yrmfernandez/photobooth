import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { DEFAULT_SETTINGS, db } from './database'
import type { AppSettings } from '../types'

export function useSettings(): AppSettings {
  const s = useLiveQuery(() => db.settings.get('app'), [])
  return { ...DEFAULT_SETTINGS, ...s }
}

export function useActiveEvent() {
  const settings = useSettings()
  return useLiveQuery(
    async () => (settings.activeEventId ? db.events.get(settings.activeEventId) : undefined),
    [settings.activeEventId],
  )
}

/** Object URL for a blob that is revoked automatically. */
export function useObjectUrl(blob: Blob | undefined | null): string | undefined {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!blob) {
      setUrl(undefined)
      return
    }
    const u = URL.createObjectURL(blob)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [blob])
  return url
}

/** Settings plus a flag telling whether they have been read from IndexedDB yet. */
export function useSettingsLoaded(): [AppSettings, boolean] {
  const s = useLiveQuery(async () => (await db.settings.get('app')) ?? null, [])
  return [{ ...DEFAULT_SETTINGS, ...(s ?? {}) }, s !== undefined]
}

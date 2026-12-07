export interface StorageInfo {
  usage: number
  quota: number
  persisted: boolean
  supported: boolean
  low: boolean
}

const LOW_FREE_BYTES = 300 * 1024 * 1024

export async function getStorageInfo(): Promise<StorageInfo> {
  if (!navigator.storage?.estimate) {
    return { usage: 0, quota: 0, persisted: false, supported: false, low: false }
  }
  const { usage = 0, quota = 0 } = await navigator.storage.estimate()
  const persisted = (await navigator.storage.persisted?.()) ?? false
  const low = quota > 0 && (quota - usage < LOW_FREE_BYTES || usage / quota > 0.85)
  return { usage, quota, persisted, supported: true, low }
}

/** Ask the browser not to evict our data under storage pressure. */
export async function requestPersistence(): Promise<boolean> {
  return (await navigator.storage?.persist?.()) ?? false
}

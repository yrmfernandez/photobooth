import type { AppSettings } from '../types'
import type { SizeIn } from '../utils/printProfiles'

type Station = Pick<AppSettings, 'stationAddress' | 'stationCode'>

const UNREACHABLE =
  "Can't reach the laptop. Check that Photobooth Printer is open there, both are on the same Wi-Fi, the laptop page was approved once on this tablet, and you tapped Allow if the browser asked about devices on the local network."

/** Turn what the operator typed (usually just an IP address) into the laptop's web address. */
export function stationUrl(address: string): string | null {
  const host = address.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '')
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return null
  return `https://${host.includes(':') ? host : `${host}:8443`}`
}

async function call(station: Station, path: string, timeoutMs: number, init: RequestInit = {}): Promise<string> {
  const base = stationUrl(station.stationAddress)
  if (!base) throw new Error('Enter the laptop address in Settings first.')
  const response = await fetch(base + path, {
    ...init,
    headers: { 'X-Booth-Code': station.stationCode },
    signal: AbortSignal.timeout(timeoutMs),
  })
  const reply = (await response.json()) as { ok: boolean; message: string }
  if (!reply.ok) throw new StationError(reply.message || 'The laptop refused the request.')
  return reply.message
}

/** The laptop answered, and said no. Trying again would not help. */
class StationError extends Error {}

/** Check the connection, code and printer. Resolves to the printer's name and any warning. */
export async function testStation(station: Station): Promise<string> {
  try {
    return await call(station, '/status', 10_000)
  } catch (e) {
    if (e instanceof StationError || !stationUrl(station.stationAddress)) throw e
    throw new Error(UNREACHABLE)
  }
}

/**
 * Print on the laptop. The job id makes a repeat safe: if the photo arrived but
 * the answer was lost, the laptop replies again without printing twice.
 * Resolves to a warning from the printer, or an empty string.
 */
export async function printOnStation(
  station: Station,
  jobId: string,
  blob: Blob,
  photo: SizeIn,
  copies: number,
): Promise<string> {
  const path = `/print?job=${encodeURIComponent(jobId)}&copies=${copies}&w=${photo.widthIn}&h=${photo.heightIn}`
  for (let attempt = 1; ; attempt++) {
    try {
      return await call(station, path, 45_000, { method: 'POST', body: blob })
    } catch (e) {
      if (e instanceof StationError || !stationUrl(station.stationAddress)) throw e
      if (attempt === 2) throw new Error(`${UNREACHABLE} Look at the printer before printing again.`)
      await new Promise((r) => setTimeout(r, 1500))
    }
  }
}

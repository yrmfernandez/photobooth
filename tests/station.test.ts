import { afterEach, describe, expect, it, vi } from 'vitest'
import { printOnStation, stationUrl } from '../src/services/stationService'

const station = { stationAddress: '192.168.137.1', stationCode: '123456' }
const photo = { widthIn: 4, heightIn: 6 }
const reply = (ok: boolean, message = '') => new Response(JSON.stringify({ ok, message }))

afterEach(() => vi.unstubAllGlobals())

describe('stationUrl', () => {
  it('accepts a bare address, a pasted link, or another port', () => {
    expect(stationUrl(' 192.168.137.1 ')).toBe('https://192.168.137.1:8443')
    expect(stationUrl('https://192.168.137.1:8443/')).toBe('https://192.168.137.1:8443')
    expect(stationUrl('192.168.1.5:9000')).toBe('https://192.168.1.5:9000')
  })
  it('rejects empty or unusable text', () => {
    expect(stationUrl('')).toBeNull()
    expect(stationUrl('192.168.1.5 or 10.0.0.2')).toBeNull()
  })
})

describe('printOnStation', () => {
  it('repeats a lost request with the same job id', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(reply(true))
    vi.stubGlobal('fetch', fetch)
    await printOnStation(station, 'job-12345', new Blob(['x']), photo, 2)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[0][0]).toBe(fetch.mock.calls[1][0])
    expect(fetch.mock.calls[0][0]).toContain('job=job-12345&copies=2')
  })
  it('does not repeat when the laptop says no', async () => {
    const fetch = vi.fn().mockResolvedValue(reply(false, 'Wrong code'))
    vi.stubGlobal('fetch', fetch)
    await expect(printOnStation(station, 'job-12345', new Blob(['x']), photo, 1)).rejects.toThrow('Wrong code')
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

// @vitest-environment node
// Live check of OllamaClient against a real Ollama with the phonon model. Opt-in:
//   OLLAMA_LIVE=1 npx vitest run tests/live        (OLLAMA_URL overrides http://localhost:11434)
// Node's fetch sends no Origin header, so this does NOT exercise OLLAMA_ORIGINS; the extension-origin path is
// covered by tests/e2e/live-ollama.spec.ts (`npm run e2e:live`).
import { describe, expect, it } from 'vitest'
import { OllamaClient } from '../../src/ollama/client'

const LIVE = process.env.OLLAMA_LIVE === '1'
const BASE_URL = process.env.OLLAMA_URL ?? 'http://localhost:11434'
const BYTES_PER_SECOND = 24000 * 2 // 24 kHz mono 16-bit

/** Duration (s) from the WAV header's fmt byte rate and data chunk size. */
function headerDuration(bytes: Uint8Array): number {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  expect(tag(0)).toBe('RIFF')
  expect(tag(8)).toBe('WAVE')
  expect(dv.getUint32(4, true)).toBe(bytes.length - 8)
  let byteRate = 0
  for (let p = 12; p + 8 <= bytes.length; ) {
    const id = tag(p)
    const size = dv.getUint32(p + 4, true)
    if (id === 'fmt ') byteRate = dv.getUint32(p + 16, true)
    if (id === 'data') {
      expect(byteRate, 'no fmt chunk before data').toBeGreaterThan(0)
      expect(p + 8 + size).toBe(bytes.length)
      return size / byteRate
    }
    p += 8 + size + (size % 2)
  }
  throw new Error('no data chunk in the WAV')
}

describe.skipIf(!LIVE)(`live Ollama at ${BASE_URL}`, () => {
  const client = new OllamaClient(BASE_URL)

  it('health() is ok and lists the voices', { timeout: 30_000 }, async () => {
    const h = await client.health()
    if (!h.ok) throw new Error(`Ollama health failed (${h.error.kind}): ${h.error.message}\nFix: ${h.error.fix}`)
    expect(h.voices).toEqual(expect.arrayContaining(['default', 'Freya']))
  })

  it('listVoices() includes default and Freya', { timeout: 30_000 }, async () => {
    expect(await client.listVoices()).toEqual(expect.arrayContaining(['default', 'Freya']))
  })

  it('synthesize() returns a WAV with a repaired header; a second call is fast', { timeout: 60_000 }, async () => {
    const t0 = performance.now()
    const blob = await client.synthesize('Hello there.', 'Freya')
    const first = performance.now() - t0
    expect(blob.type).toBe('audio/wav')
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const fromHeader = headerDuration(bytes)
    const fromSize = bytes.length / BYTES_PER_SECOND
    expect(fromHeader).toBeGreaterThan(0.2)
    expect(Math.abs(fromHeader - fromSize) / fromSize).toBeLessThan(0.25)

    const t1 = performance.now()
    const again = await client.synthesize('Hello there.', 'Freya')
    const second = performance.now() - t1
    expect(again.size).toBeGreaterThan(44)
    console.log(`live synth: first ${first.toFixed(0)} ms, second ${second.toFixed(0)} ms, ${fromHeader.toFixed(2)} s audio`)
    expect(second).toBeLessThan(1500)
  })
})

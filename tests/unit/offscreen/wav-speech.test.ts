import { describe, expect, it } from 'vitest'
import { speechBounds } from '../../../src/offscreen/wav-speech'
import { makeWav } from '../../support/mock-ollama'

const RATE = 24000
const samples = (ms: number) => Math.round((RATE * ms) / 1000)

/** A 1 s tone with 120 ms of zero samples before it and 600 ms after it. */
function padded(streaming: boolean): Uint8Array {
  const wav = makeWav(1000, 440, streaming)
  const header = Buffer.from(wav.subarray(0, 44))
  const data = Buffer.concat([Buffer.alloc(samples(120) * 2), wav.subarray(44), Buffer.alloc(samples(600) * 2)])
  if (!streaming) {
    header.writeUInt32LE(36 + data.length, 4)
    header.writeUInt32LE(data.length, 40)
  }
  return new Uint8Array(Buffer.concat([header, data]))
}

/** A valid tone WAV with one header field overwritten. */
function withField(offset: number, value: number): Uint8Array {
  const wav = makeWav(200, 440, false)
  wav.writeUInt16LE(value, offset)
  return new Uint8Array(wav)
}

describe('speechBounds', () => {
  it.each([false, true])('finds the tone between the silences (streaming header: %s)', (streaming) => {
    const b = speechBounds(padded(streaming))!
    expect(Math.abs(b.start - 0.12)).toBeLessThanOrEqual(0.02)
    expect(Math.abs(b.end - 1.12)).toBeLessThanOrEqual(0.02)
  })

  it('reads a view that does not start at the beginning of its buffer', () => {
    const wav = padded(false)
    const shifted = new Uint8Array(wav.length + 3)
    shifted.set(wav, 3)
    expect(speechBounds(shifted.subarray(3))).toEqual(speechBounds(wav))
  })

  it('never ends past the audio (a last window shorter than windowMs)', () => {
    expect(speechBounds(new Uint8Array(makeWav(210, 440, false)))).toEqual({ start: 0, end: 0.21 })
  })

  it('applies windowMs and threshold', () => {
    const wav = padded(false)
    expect(speechBounds(wav, { windowMs: 500 })).toEqual({ start: 0, end: 1.5 })
    expect(speechBounds(wav, { threshold: 1.01 })).toBeNull()
  })

  it('gives null for all silence', () => {
    const wav = makeWav(500, 440, false)
    wav.fill(0, 44)
    expect(speechBounds(new Uint8Array(wav))).toBeNull()
  })

  it('gives null for 8-bit and non-PCM data', () => {
    expect(speechBounds(withField(34, 8))).toBeNull()
    expect(speechBounds(withField(20, 3))).toBeNull() // IEEE float
  })

  it('gives null for truncated or foreign bytes and never throws', () => {
    const wav = new Uint8Array(makeWav(200, 440, false))
    for (const n of [0, 3, 11, 12, 19, 22, 35, 36, 43, 44, 100, wav.length - 1]) {
      expect(speechBounds(wav.subarray(0, n)), `length ${n}`).toBeNull()
    }
    expect(speechBounds(new TextEncoder().encode('not a wav file, just some text bytes'))).toBeNull()
  })
})

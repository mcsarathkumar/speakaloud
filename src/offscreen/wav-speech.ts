/** Seconds from the start of the audio to where the speech begins and ends. */
export interface SpeechBounds { start: number; end: number }

/** The data size of a streaming WAV header: the samples run to the end of the bytes. */
const STREAMING = 0xffffffff

interface Pcm16 { view: DataView; offset: number; frames: number; channels: number; rate: number }

/** The 16-bit PCM samples of a WAV file; null for any other format, or for truncated or foreign bytes. */
function readPcm16(bytes: Uint8Array): Pcm16 | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const id = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  if (bytes.length < 12 || id(0) !== 'RIFF' || id(8) !== 'WAVE') return null
  let format: { channels: number; rate: number } | null = null
  for (let at = 12; at + 8 <= bytes.length; ) {
    const chunk = id(at)
    const size = view.getUint32(at + 4, true)
    const body = at + 8
    if (chunk === 'data') {
      const length = size === STREAMING ? bytes.length - body : size
      if (!format || body + length > bytes.length) return null
      const frames = Math.floor(length / (format.channels * 2))
      return { view, offset: body, frames, ...format }
    }
    if (body + size > bytes.length) return null
    if (chunk === 'fmt ') {
      if (size < 16 || view.getUint16(body, true) !== 1 || view.getUint16(body + 14, true) !== 16) return null
      const channels = view.getUint16(body + 2, true)
      const rate = view.getUint32(body + 4, true)
      if (channels === 0 || rate === 0) return null
      format = { channels, rate }
    }
    at = body + size + (size % 2) // chunks are padded to an even length
  }
  return null
}

/**
 * Where the speech starts and ends in a 16-bit PCM WAV (else null): the first and last window whose RMS is at least
 * `threshold` times that of the loudest window. Null when no window qualifies (e.g. all silence). Never throws on
 * malformed bytes.
 */
export function speechBounds(bytes: Uint8Array, opts: { windowMs?: number; threshold?: number } = {}): SpeechBounds | null {
  const pcm = readPcm16(bytes)
  if (!pcm) return null
  const { view, offset, frames, channels, rate } = pcm
  const size = Math.max(1, Math.round((rate * (opts.windowMs ?? 20)) / 1000))
  const rms: number[] = []
  let loudest = 0
  for (let first = 0; first < frames; first += size) {
    const from = first * channels
    const to = Math.min(frames, first + size) * channels
    let sum = 0
    for (let i = from; i < to; i++) sum += view.getInt16(offset + i * 2, true) ** 2
    const level = Math.sqrt(sum / (to - from))
    rms.push(level)
    loudest = Math.max(loudest, level)
  }
  if (loudest === 0) return null
  const speaks = (level: number) => level >= (opts.threshold ?? 0.1) * loudest
  const start = rms.findIndex(speaks)
  if (start < 0) return null
  let end = rms.length - 1
  while (!speaks(rms[end]!)) end--
  return { start: (start * size) / rate, end: Math.min(frames, (end + 1) * size) / rate }
}

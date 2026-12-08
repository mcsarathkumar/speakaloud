import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

const RATE = 24000

/** 24 kHz mono 16-bit PCM sine WAV. streaming=true mimics Ollama's 0xffffffff header sizes. */
export function makeWav(ms: number, hz: number, streaming: boolean): Buffer {
  const samples = Math.round((RATE * ms) / 1000)
  const dataLen = samples * 2
  const buf = Buffer.alloc(44 + dataLen)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(streaming ? 0xffffffff : 36 + dataLen, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(RATE, 24)
  buf.writeUInt32LE(RATE * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(streaming ? 0xffffffff : dataLen, 40)
  for (let i = 0; i < samples; i++) {
    buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / RATE) * 12000), 44 + i * 2)
  }
  return buf
}

export interface MockOptions {
  originPolicy?: 'allow' | 'block'
  synthDelayMs?: number
  failFromCall?: number
  /** Sentences answered with HTTP 500 (the returned `failInputs` set can be changed while the mock runs). */
  failInputs?: string[]
  voices?: string[]
  models?: string[]
  /** The voices of particular models; the others have `voices`. */
  voicesByModel?: Record<string, string[]>
  audioMs?: number // length of every synthesized WAV, default 300
}

export async function startMockOllama(o: MockOptions = {}): Promise<{
  url: string
  calls: { voice: string; input: string; origin?: string }[]
  rawBodies: Record<string, unknown>[]
  /** Paths of requests refused with 403 by originPolicy 'block' (they never reach `calls`). */
  rejected: string[]
  failInputs: Set<string>
  close(): Promise<void>
}> {
  const voices = o.voices ?? ['alba', 'marius', 'jean']
  const models = o.models ?? ['phonon:latest']
  const calls: { voice: string; input: string; origin?: string }[] = []
  const rawBodies: Record<string, unknown>[] = []
  const rejected: string[] = []
  const failInputs = new Set(o.failInputs ?? [])
  let synthCount = 0

  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  const readBody = (req: IncomingMessage) =>
    new Promise<string>((resolve) => {
      let s = ''
      req.on('data', (c) => (s += c))
      req.on('end', () => resolve(s))
    })

  const server = createServer(async (req, res) => {
    const origin = req.headers.origin
    if (o.originPolicy === 'block' && origin !== undefined) {
      rejected.push((req.url ?? '').split('?')[0]!)
      res.writeHead(403)
      res.end()
      return
    }
    const path = (req.url ?? '').split('?')[0]
    if (req.method === 'GET' && path === '/api/tags') {
      return json(res, 200, {
        models: models.map((name) => ({ name, model: name, capabilities: ['speech'] })),
      })
    }
    const raw = await readBody(req)
    let body: Record<string, unknown> = {}
    try {
      body = raw ? JSON.parse(raw) : {}
    } catch {
      return json(res, 400, { error: { message: 'invalid json' } })
    }
    // As Ollama does: "phonon" is "phonon:latest", and a model that is not installed is a 404.
    const asked = typeof body.model === 'string' && !body.model.includes(':') ? `${body.model}:latest` : String(body.model)
    const missing = () => json(res, 404, { error: { message: `model '${asked}' not found` } })
    if (req.method === 'POST' && path === '/api/show') {
      if (!models.includes(asked)) return missing()
      return json(res, 200, { voices: o.voicesByModel?.[asked] ?? voices, capabilities: ['speech'] })
    }
    if (req.method === 'POST' && path === '/v1/audio/speech') {
      if (!models.includes(asked)) return missing()
      if ('speed' in body && body.speed !== 1) {
        return json(res, 400, { error: { message: 'only speed 1 is supported' } })
      }
      const fmt = body.response_format
      if (fmt !== undefined && fmt !== 'wav' && fmt !== 'pcm') {
        return json(res, 400, {
          error: { message: `response_format "${String(fmt)}" is not supported, use wav or pcm` },
        })
      }
      synthCount++
      calls.push({ voice: String(body.voice), input: String(body.input), origin })
      rawBodies.push(body)
      if ((o.failFromCall !== undefined && synthCount >= o.failFromCall) || failInputs.has(String(body.input))) {
        return json(res, 500, { error: { message: 'synthesis failed' } })
      }
      if (o.synthDelayMs) await new Promise((r) => setTimeout(r, o.synthDelayMs))
      if (res.destroyed) return
      const wav = makeWav(o.audioMs ?? 300, 440, true)
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Transfer-Encoding': 'chunked' })
      res.write(wav.subarray(0, 44))
      res.end(wav.subarray(44))
      return
    }
    json(res, 404, { error: { message: 'not found' } })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    rawBodies,
    rejected,
    failInputs,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}

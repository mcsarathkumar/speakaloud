import { DEFAULT_SETTINGS, PHONON_MODEL } from '../shared/settings'
import type { ErrorInfo, ErrorKind } from '../shared/types'
import { fixFor } from './fixes'

/** `models`: the installed phonon models; `model`: the one in use, whose `voices` these are. */
export type Health = { ok: true; voices: string[]; models: string[]; model: string } | { ok: false; error: ErrorInfo }

export class SynthError extends Error {
  info: ErrorInfo
  constructor(info: ErrorInfo) {
    super(info.message)
    this.name = 'SynthError'
    this.info = info
  }
}

function detectPlatform(): 'mac' | 'linux' | 'windows' {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  if (/Mac/i.test(ua)) return 'mac'
  if (/Win/i.test(ua)) return 'windows'
  return 'linux'
}

function info(kind: ErrorKind, message: string): ErrorInfo {
  return { kind, message, fix: fixFor(kind, detectPlatform()) }
}

const NOT_INSTALLED = 'The phonon model is not installed.'

const tagged = (name: string): string => (name.includes(':') ? name : `${name}:latest`)

/** Of the installed models: the wanted one, else phonon:latest, else the first. */
const pick = (installed: string[], wanted: string): string | undefined =>
  [wanted, 'phonon'].map((n) => installed.find((i) => tagged(i) === tagged(n))).find(Boolean) ?? installed[0]

export class OllamaClient {
  private baseUrl: string
  private fetchImpl: typeof fetch

  private model: string

  constructor(baseUrl: string, fetchImpl?: typeof fetch, model = DEFAULT_SETTINGS.model) {
    this.model = model
    this.baseUrl = baseUrl.replace(/\/+$/, '')
    this.fetchImpl = fetchImpl ?? ((input, init) => fetch(input, init))
  }

  private async request(path: string, init?: RequestInit): Promise<Response> {
    let res: Response
    try {
      res = await this.fetchImpl(new URL(path, this.baseUrl + '/').toString(), init)
    } catch (e) {
      if (init?.signal?.aborted) throw e
      if (e instanceof TypeError) {
        throw new SynthError(info('unreachable', `Cannot reach Ollama at ${this.baseUrl}.`))
      }
      throw e
    }
    if (res.status === 403) {
      throw new SynthError(info('origin-blocked', 'Ollama rejected the extension origin (HTTP 403).'))
    }
    return res
  }

  async health(): Promise<Health> {
    try {
      const models = await this.installed()
      const model = pick(models, this.model)
      if (!model) return { ok: false, error: info('model-missing', NOT_INSTALLED) }
      return { ok: true, voices: await this.listVoices(model), models, model }
    } catch (e) {
      if (e instanceof SynthError) return { ok: false, error: e.info }
      return { ok: false, error: info('unreachable', e instanceof Error ? e.message : String(e)) }
    }
  }

  /** The installed phonon models. */
  private async installed(): Promise<string[]> {
    const res = await this.request('api/tags')
    if (!res.ok) throw new SynthError(info('unreachable', `Ollama answered HTTP ${res.status}.`))
    const body = (await res.json()) as { models?: { name?: string; model?: string }[] }
    return (body.models ?? []).map((m) => m.name ?? m.model ?? '').filter((name) => PHONON_MODEL.test(name))
  }

  async listVoices(model = this.model): Promise<string[]> {
    const res = await this.request('api/show', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
    })
    if (res.status === 404) throw new SynthError(info('model-missing', NOT_INSTALLED))
    if (!res.ok) throw new SynthError(info('synthesis-failed', `Listing voices failed (HTTP ${res.status}).`))
    const body = (await res.json()) as { voices?: string[] }
    return Array.isArray(body.voices) ? body.voices : []
  }

  async synthesize(text: string, voice: string, signal?: AbortSignal): Promise<Blob> {
    const speak = (): Promise<Response> => this.request('v1/audio/speech', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.model, input: text, voice }),
      signal,
    })
    let res = await speak()
    if (res.status === 404) {
      // The saved model has been removed (or only a tagged one is installed): carry on with one that is there.
      const other = pick(await this.installed(), this.model)
      if (other && other !== this.model) {
        this.model = other
        res = await speak()
      }
    }
    if (res.status === 404) throw new SynthError(info('model-missing', NOT_INSTALLED))
    if (!res.ok) throw new SynthError(info('synthesis-failed', `Speech synthesis failed (HTTP ${res.status}).`))
    const bytes = new Uint8Array(await res.arrayBuffer())
    const fixed = fixStreamingWav(bytes)
    return new Blob([fixed as BlobPart], { type: 'audio/wav' })
  }
}

/** Patch the 0xffffffff RIFF/data sizes of a streaming WAV so players can seek and report duration. */
export function fixStreamingWav(bytes: Uint8Array): Uint8Array {
  const out = bytes.slice()
  // find the 'data' chunk id (after the 12-byte RIFF header)
  let dataIdx = -1
  for (let i = 12; i + 8 <= out.length; i++) {
    if (out[i] === 0x64 && out[i + 1] === 0x61 && out[i + 2] === 0x74 && out[i + 3] === 0x61) {
      dataIdx = i
      break
    }
  }
  if (dataIdx < 0) return out
  let end = out.length
  if ((end - (dataIdx + 8)) % 2 === 1) end -= 1
  const trimmed = end === out.length ? out : out.slice(0, end)
  const tdv = new DataView(trimmed.buffer, trimmed.byteOffset, trimmed.byteLength)
  tdv.setUint32(4, trimmed.length - 8, true)
  tdv.setUint32(dataIdx + 4, trimmed.length - (dataIdx + 8), true)
  return trimmed
}

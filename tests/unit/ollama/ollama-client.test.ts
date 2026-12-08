import { afterEach, describe, expect, it, vi } from 'vitest'
import { OllamaClient, SynthError, fixStreamingWav } from '../../../src/ollama/client'
import { fixFor } from '../../../src/ollama/fixes'
import { makeWav, startMockOllama } from '../../support/mock-ollama'

type Mock = Awaited<ReturnType<typeof startMockOllama>>
const open: Mock[] = []
async function mock(o?: Parameters<typeof startMockOllama>[0]): Promise<Mock> {
  const m = await startMockOllama(o)
  open.push(m)
  return m
}
afterEach(async () => {
  await Promise.all(open.splice(0).map((m) => m.close()))
})

// Node fetch sends no Origin; a browser always does. Simulate the browser.
const withOrigin: typeof fetch = (input, init) => {
  const headers = new Headers(init?.headers)
  headers.set('Origin', 'chrome-extension://test-extension-id')
  return fetch(input, { ...init, headers })
}

describe('fixStreamingWav', () => {
  it('patches RIFF and data sizes of a streaming header', () => {
    const streaming = new Uint8Array(makeWav(500, 440, true))
    const fixed = fixStreamingWav(streaming)
    const dv = new DataView(fixed.buffer, fixed.byteOffset, fixed.byteLength)
    expect(dv.getUint32(4, true)).toBe(fixed.length - 8)
    expect(dv.getUint32(40, true)).toBe(fixed.length - 44)
    expect(Buffer.from(fixed).equals(makeWav(500, 440, false))).toBe(true)
  })

  it('trims a trailing odd byte', () => {
    const odd = new Uint8Array([...makeWav(10, 440, true), 7])
    const fixed = fixStreamingWav(odd)
    expect(fixed.length % 2).toBe(0)
    const dv = new DataView(fixed.buffer, fixed.byteOffset, fixed.byteLength)
    expect(dv.getUint32(40, true)).toBe(fixed.length - 44)
  })
})

describe('OllamaClient against the mock', () => {
  it('synthesize sends exactly {model, input, voice} and returns audio/wav', async () => {
    const m = await mock()
    const client = new OllamaClient(m.url)
    const blob = await client.synthesize('Hello there.', 'alba')
    expect(blob.type).toBe('audio/wav')
    expect(m.calls).toHaveLength(1)
    expect(m.calls[0]).toMatchObject({ voice: 'alba', input: 'Hello there.' })
    expect(Object.keys(m.rawBodies[0]).sort()).toEqual(['input', 'model', 'voice'])
    expect(m.rawBodies[0].model).toBe('phonon')
    expect('speed' in m.rawBodies[0]).toBe(false)
    const bytes = new Uint8Array(await blob.arrayBuffer())
    expect(Buffer.from(bytes).equals(Buffer.from(fixStreamingWav(new Uint8Array(makeWav(300, 440, true)))))).toBe(true)
  })

  it('listVoices and health return the voices', async () => {
    const m = await mock({ voices: ['alba', 'marius'] })
    const client = new OllamaClient(m.url)
    expect(await client.listVoices()).toEqual(['alba', 'marius'])
    expect(await client.health()).toEqual({ ok: true, voices: ['alba', 'marius'], models: ['phonon:latest'], model: 'phonon:latest' })
  })

  it('health works with an Origin present when allowed', async () => {
    const m = await mock({ originPolicy: 'allow' })
    const client = new OllamaClient(m.url, withOrigin)
    expect((await client.health()).ok).toBe(true)
  })

  it('health reports origin-blocked with the OLLAMA_ORIGINS fix', async () => {
    const m = await mock({ originPolicy: 'block' })
    const client = new OllamaClient(m.url, withOrigin)
    const h = await client.health()
    expect(h.ok).toBe(false)
    if (!h.ok) {
      expect(h.error.kind).toBe('origin-blocked')
      expect(h.error.fix).toContain('OLLAMA_ORIGINS')
    }
  })

  it('health reports unreachable for a closed port', async () => {
    const m = await mock()
    const url = m.url
    await m.close()
    const h = await new OllamaClient(url).health()
    expect(h.ok === false && h.error.kind).toBe('unreachable')
  })

  it('health reports model-missing when phonon is not pulled', async () => {
    const m = await mock({ models: ['qwen3:0.6b'] })
    const h = await new OllamaClient(m.url).health()
    expect(h.ok).toBe(false)
    if (!h.ok) {
      expect(h.error.kind).toBe('model-missing')
      expect(h.error.fix).toContain('ollama pull phonon')
    }
  })

  it('synthesize throws SynthError synthesis-failed on HTTP 500', async () => {
    const m = await mock({ failFromCall: 1 })
    const client = new OllamaClient(m.url)
    const err = await client.synthesize('x', 'alba').catch((e) => e)
    expect(err).toBeInstanceOf(SynthError)
    expect(err.info.kind).toBe('synthesis-failed')
  })

  it('synthesize maps a 403 to origin-blocked', async () => {
    const m = await mock({ originPolicy: 'block' })
    const err = await new OllamaClient(m.url, withOrigin).synthesize('x', 'alba').catch((e) => e)
    expect(err).toBeInstanceOf(SynthError)
    expect(err.info.kind).toBe('origin-blocked')
  })

  it('an aborted signal rejects without a SynthError', async () => {
    const m = await mock({ synthDelayMs: 500 })
    const ac = new AbortController()
    const p = new OllamaClient(m.url).synthesize('x', 'alba', ac.signal).catch((e) => e)
    ac.abort()
    const err = await p
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(SynthError)
  })
})

describe('fixFor', () => {
  it('origin-blocked names this extension alone, ready to paste', () => {
    for (const platform of ['mac', 'linux', 'windows'] as const) {
      const fix = fixFor('origin-blocked', platform, 'abcdefghijklmnop')
      expect(fix).toContain('chrome-extension://abcdefghijklmnop')
      expect(fix).not.toContain('chrome-extension://*')
    }
  })
  it('takes the ID from the running extension', () => {
    vi.stubGlobal('chrome', { runtime: { id: 'runningid' } })
    expect(fixFor('origin-blocked', 'mac')).toContain('launchctl setenv OLLAMA_ORIGINS "chrome-extension://runningid"')
    vi.unstubAllGlobals()
  })
  it('origin-blocked per platform', () => {
    expect(fixFor('origin-blocked', 'mac')).toContain('launchctl setenv OLLAMA_ORIGINS "chrome-extension://*"')
    expect(fixFor('origin-blocked', 'linux')).toContain('systemctl edit ollama')
    expect(fixFor('origin-blocked', 'windows')).toContain('setx OLLAMA_ORIGINS')
  })
  it('other kinds', () => {
    expect(fixFor('model-missing', 'mac')).toContain('ollama pull phonon')
    for (const k of ['unreachable', 'synthesis-failed', 'no-text'] as const) {
      expect(fixFor(k, 'linux').length).toBeGreaterThan(10)
    }
  })
})

describe('choosing a phonon model', () => {
  const TWO = { models: ['phonon:latest', 'phonon:small', 'qwen3:0.6b'], voicesByModel: { 'phonon:small': ['pip'] } }

  it('lists the phonon models, and gives the voices of the chosen one', async () => {
    const m = await mock(TWO)
    const health = await new OllamaClient(m.url, undefined, 'phonon:small').health()
    expect(health).toEqual({ ok: true, voices: ['pip'], models: ['phonon:latest', 'phonon:small'], model: 'phonon:small' })
  })

  it('synthesizes with the chosen model', async () => {
    const m = await mock(TWO)
    await new OllamaClient(m.url, undefined, 'phonon:small').synthesize('Hello.', 'pip')
    expect(m.rawBodies[0]!.model).toBe('phonon:small')
  })

  it('uses phonon:latest, else the first installed, when the chosen one is not there', async () => {
    const withLatest = await mock(TWO)
    expect(await new OllamaClient(withLatest.url, undefined, 'phonon:gone').health()).toMatchObject({ model: 'phonon:latest' })
    const without = await mock({ models: ['phonon:small'] })
    expect(await new OllamaClient(without.url).health()).toMatchObject({ ok: true, model: 'phonon:small' })
    await new OllamaClient(without.url).synthesize('Hello.', 'alba')
    expect(without.rawBodies.map((b) => b.model)).toEqual(['phonon:small'])
  })

  it('says the model is missing when there is no phonon model at all', async () => {
    const m = await mock({ models: ['qwen3:0.6b'] })
    await expect(new OllamaClient(m.url).synthesize('Hello.', 'alba')).rejects.toMatchObject({ info: { kind: 'model-missing' } })
  })
})

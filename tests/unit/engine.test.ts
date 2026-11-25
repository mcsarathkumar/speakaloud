import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../../src/offscreen/engine'

/** Minimal stand-in for HTMLAudioElement: jsdom does not implement media playback. */
class FakeAudio extends EventTarget {
  src = ''
  playbackRate = 1
  defaultPlaybackRate = 1
  preservesPitch = false
  paused = true
  muted = false
  error: { code: number } | null = null
  playResult: Promise<void> = Promise.resolve()
  play = vi.fn(() => {
    this.paused = false
    return this.playResult
  })
  pause = vi.fn(() => {
    this.paused = true
  })
  load = vi.fn()
  removeAttribute(name: string) {
    if (name === 'src') this.src = ''
  }
  fire(type: string) {
    this.dispatchEvent(new Event(type))
  }
}

let audio: FakeAudio
let urls: string[]
let revoked: string[]
const doc = { createElement: () => audio } as unknown as Document

beforeEach(() => {
  audio = new FakeAudio()
  urls = []
  revoked = []
  let n = 0
  vi.stubGlobal('URL', Object.assign(Object.create(URL), {
    createObjectURL: () => { const u = `blob:fake/${++n}`; urls.push(u); return u },
    revokeObjectURL: (u: string) => void revoked.push(u),
  }))
})
afterEach(() => vi.unstubAllGlobals())

const blob = () => new Blob(['x'], { type: 'audio/wav' })
const tick = () => new Promise((r) => setTimeout(r, 0))

function track(p: Promise<void>) {
  const s: { v: 'pending' | 'resolved' | 'rejected'; err?: unknown } = { v: 'pending' }
  p.then(() => { s.v = 'resolved' }, (err) => { s.v = 'rejected'; s.err = err })
  return s
}

describe('AudioEngine', () => {
  it('sets rate and preservesPitch before play, resolves started on playing and ended on ended', async () => {
    const e = new AudioEngine(doc)
    audio.play.mockImplementation(() => {
      expect(audio.playbackRate).toBe(1.5)
      expect(audio.preservesPitch).toBe(true)
      audio.paused = false
      return Promise.resolve()
    })
    const h = e.play(blob(), 1.5)
    expect(audio.src).toBe(urls[0])
    expect(audio.play).toHaveBeenCalledTimes(1)
    const started = track(h.started)
    const ended = track(h.ended)
    await tick()
    expect(started.v).toBe('pending')
    audio.fire('playing')
    await tick()
    expect(started.v).toBe('resolved')
    expect(ended.v).toBe('pending')
    audio.fire('ended')
    await tick()
    expect(ended.v).toBe('resolved')
    expect(revoked).toEqual([urls[0]])
  })

  it('setMuted before playback mutes the element, and the next play() keeps it muted', async () => {
    const e = new AudioEngine(doc)
    e.setMuted(true)
    expect(audio.muted).toBe(true)
    audio.muted = false // the element lost it (e.g. a reset): play() re-applies the engine's flag
    audio.play.mockImplementation(() => {
      expect(audio.muted).toBe(true)
      audio.paused = false
      return Promise.resolve()
    })
    e.play(blob(), 1)
    expect(audio.muted).toBe(true)
  })

  it('setMuted during playback does not pause, restart or settle the sentence, and survives the next play()', async () => {
    const e = new AudioEngine(doc)
    const h1 = e.play(blob(), 1.25)
    audio.fire('playing')
    await tick()
    const ended = track(h1.ended)
    e.setMuted(true)
    expect(audio.muted).toBe(true)
    expect(audio.pause).not.toHaveBeenCalled()
    expect(audio.play).toHaveBeenCalledTimes(1)
    expect(audio.src).toBe(urls[0])
    expect(audio.playbackRate).toBe(1.25)
    await tick()
    expect(ended.v).toBe('pending')
    audio.fire('ended')
    await tick()
    expect(ended.v).toBe('resolved')

    audio.muted = false
    e.play(blob(), 1)
    expect(audio.muted).toBe(true)

    e.setMuted(false)
    expect(audio.muted).toBe(false)
    e.play(blob(), 1)
    expect(audio.muted).toBe(false)
  })

  it('stop() rejects ended (and a pending started) with AbortError and revokes the URL', async () => {
    const e = new AudioEngine(doc)
    const h = e.play(blob(), 1)
    const started = track(h.started)
    const ended = track(h.ended)
    e.stop()
    await tick()
    expect(audio.pause).toHaveBeenCalled()
    expect(started.v).toBe('rejected')
    expect(ended.v).toBe('rejected')
    expect((ended.err as DOMException).name).toBe('AbortError')
    expect(ended.err).toBeInstanceOf(DOMException)
    expect(revoked).toEqual([urls[0]])
    // events after stop are ignored
    audio.fire('ended')
    await tick()
    expect(revoked).toEqual([urls[0]])
  })

  it('a media error rejects started and ended with a plain Error, not an AbortError', async () => {
    const e = new AudioEngine(doc)
    const h = e.play(blob(), 1)
    const started = track(h.started)
    const ended = track(h.ended)
    audio.error = { code: 4 }
    audio.fire('error')
    await tick()
    expect(started.v).toBe('rejected')
    expect(ended.v).toBe('rejected')
    expect(ended.err).toBeInstanceOf(Error)
    expect((ended.err as Error).name).not.toBe('AbortError')
    expect(revoked).toEqual([urls[0]])
  })

  it('a non-abort play() rejection is a plain Error; an AbortError from play() is ignored', async () => {
    const e = new AudioEngine(doc)
    audio.playResult = Promise.reject(new DOMException('interrupted', 'AbortError'))
    const h1 = e.play(blob(), 1)
    const s1 = track(h1.ended)
    await tick()
    expect(s1.v).toBe('pending')
    e.stop()

    audio.playResult = Promise.reject(new DOMException('no gesture', 'NotAllowedError'))
    const h2 = e.play(blob(), 1)
    const s2 = track(h2.ended)
    await tick()
    expect(s2.v).toBe('rejected')
    expect((s2.err as Error).name).not.toBe('AbortError')
  })

  it('a NotAllowedError from play() reports blocked playback, without the "Restart Ollama" fix', async () => {
    const e = new AudioEngine(doc)
    audio.playResult = Promise.reject(new DOMException('no gesture', 'NotAllowedError'))
    const ended = track(e.play(blob(), 1).ended)
    await tick()
    expect(ended.v).toBe('rejected')
    const info = (ended.err as { info?: { kind: string; message: string; fix?: string } }).info
    expect(info?.kind).toBe('synthesis-failed')
    expect(info?.message).toMatch(/blocked audio playback/i)
    expect(info?.fix ?? '').not.toMatch(/ollama/i)
    expect(info?.fix).toBeTruthy()
  })

  it('a synchronous NotAllowedError from play() is reported the same way', async () => {
    const e = new AudioEngine(doc)
    audio.play.mockImplementation(() => { throw new DOMException('no gesture', 'NotAllowedError') })
    const ended = track(e.play(blob(), 1).ended)
    await tick()
    expect((ended.err as { info?: { message: string } }).info?.message).toMatch(/blocked audio playback/i)
  })

  it('pause/resume map to the element; setRate keeps preservesPitch', async () => {
    const e = new AudioEngine(doc)
    const h = e.play(blob(), 1)
    const ended = track(h.ended)
    e.pause()
    expect(audio.pause).toHaveBeenCalledTimes(1)
    e.resume()
    expect(audio.play).toHaveBeenCalledTimes(2)
    e.setRate(3)
    expect(audio.playbackRate).toBe(3)
    expect(audio.defaultPlaybackRate).toBe(3)
    expect(audio.preservesPitch).toBe(true)
    await tick()
    expect(ended.v).toBe('pending')
  })

  it('a new play() aborts the outstanding handle and revokes its URL', async () => {
    const e = new AudioEngine(doc)
    const h1 = e.play(blob(), 1)
    const s1 = track(h1.ended)
    e.play(blob(), 1)
    await tick()
    expect(s1.v).toBe('rejected')
    expect((s1.err as Error).name).toBe('AbortError')
    expect(revoked).toEqual([urls[0]])
  })

  it('handles carry internal handlers so unobserved rejections are not unhandled', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const e = new AudioEngine(doc)
      e.play(blob(), 1)
      e.stop()
      e.play(blob(), 1)
      audio.fire('error')
      await new Promise((r) => setTimeout(r, 20))
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })
})

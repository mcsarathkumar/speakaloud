import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import { PlaybackController, type PlayHandle, type Player, type Synth } from '../../../src/offscreen/controller'
import { SynthError } from '../../../src/ollama/client'
import type { PlaybackState, SentenceItem } from '../../../src/shared/types'

// ---- unhandled-rejection guard: any unhandled rejection fails the test that produced it ----
const unhandled: unknown[] = []
const onUnhandled = (reason: unknown) => { unhandled.push(reason) }
beforeAll(() => { process.on('unhandledRejection', onUnhandled) })
afterAll(() => { process.off('unhandledRejection', onUnhandled) })
afterEach(async () => {
  await flush()
  await new Promise<void>((r) => setImmediate(r)) // let node report pending unhandled rejections
  expect(unhandled).toEqual([])
  unhandled.length = 0
})

async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

function abortError(): Error {
  const e = new Error('aborted')
  e.name = 'AbortError'
  return e
}

interface SynthCall {
  text: string; voice: string; signal: AbortSignal; settled: boolean
  resolve(): void; reject(err: unknown): void
}

// Records every call; results are controlled manually per call / per text.
// It deliberately does NOT reject on abort, so a "late" blob can arrive after stop().
class FakeSynth implements Synth {
  calls: SynthCall[] = []
  labels = new Map<Blob, string>()
  synthesize(text: string, voice: string, signal: AbortSignal): Promise<Blob> {
    return new Promise<Blob>((res, rej) => {
      const call: SynthCall = {
        text, voice, signal, settled: false,
        resolve: () => {
          if (call.settled) return
          call.settled = true
          const blob = new Blob([`${text}|${voice}`])
          this.labels.set(blob, `${text}|${voice}`)
          res(blob)
        },
        reject: (err) => { if (call.settled) return; call.settled = true; rej(err) },
      }
      this.calls.push(call)
    })
  }
  texts(): string[] { return this.calls.map((c) => c.text) }
  callsFor(text: string): SynthCall[] { return this.calls.filter((c) => c.text === text) }
  pending(text: string): SynthCall | undefined { return this.calls.filter((c) => c.text === text && !c.settled).pop() }
  resolve(text: string): void { const c = this.pending(text); if (!c) throw new Error(`no pending synth for ${text}`); c.resolve() }
  reject(text: string, err: unknown): void { const c = this.pending(text); if (!c) throw new Error(`no pending synth for ${text}`); c.reject(err) }
}

interface PlayRec {
  blob: Blob; rate: number; label: string; ended: boolean
  start(): void; finish(): void; abort(): void
}

// Manual player: start(n)/finish(n) control the n-th play (default: the latest one).
class FakePlayer implements Player {
  plays: PlayRec[] = []
  rates: number[] = []
  pauses = 0
  resumes = 0
  stops = 0
  // stopResolvesEnded: model a player whose `ended` resolves (instead of rejecting) after stop().
  constructor(private synth: FakeSynth, private stopResolvesEnded = false) {}
  play(blob: Blob, rate: number): PlayHandle {
    let s!: () => void, e!: () => void, x!: (err: unknown) => void
    const started = new Promise<void>((r) => { s = r })
    const ended = new Promise<void>((r, j) => { e = r; x = j })
    const rec: PlayRec = {
      blob, rate, label: this.synth.labels.get(blob) ?? '?', ended: false,
      start: () => s(),
      finish: () => { if (!rec.ended) { rec.ended = true; e() } },
      abort: () => { if (!rec.ended) { rec.ended = true; x(abortError()) } },
    }
    this.plays.push(rec)
    return { started, ended }
  }
  pause(): void { this.pauses++ }
  resume(): void { this.resumes++ }
  setRate(rate: number): void { this.rates.push(rate) }
  stop(): void { this.stops++; for (const p of this.plays) { if (this.stopResolvesEnded) p.finish(); else p.abort() } }
  last(): PlayRec { const p = this.plays.at(-1); if (!p) throw new Error('nothing played'); return p }
  labels(): string[] { return this.plays.map((p) => p.label) }
}

function makeItems(paragraphs: number[], prefix = 's'): SentenceItem[] {
  return paragraphs.map((paragraph, id) => ({ id, text: `${prefix}${id}`, paragraph }))
}

function setup(opts: { voice?: string; speed?: number; prefetch?: number; stopResolvesEnded?: boolean } = {}) {
  const synth = new FakeSynth()
  const player = new FakePlayer(synth, opts.stopResolvesEnded)
  const states: PlaybackState[] = []
  const sentences: number[] = []
  const c = new PlaybackController({
    synth, player, voice: opts.voice ?? 'Aria', speed: opts.speed ?? 1, prefetch: opts.prefetch,
    onState: (s) => states.push(s), onSentence: (i) => sentences.push(i),
  })
  const statuses = () => states.map((s) => s.status).filter((s, i, a) => i === 0 || a[i - 1] !== s)
  // Bring sentence `text` to the "playing" point: resolve its synth if pending, start the player.
  const reach = async (text: string) => {
    if (synth.pending(text)) synth.resolve(text)
    await flush()
    const p = player.last()
    expect(p.label.startsWith(`${text}|`)).toBe(true)
    p.start()
    await flush()
  }
  const finish = async () => { player.last().finish(); await flush() }
  return { c, synth, player, states, sentences, statuses, reach, finish }
}

describe('PlaybackController', () => {
  test('read of 5 items starts synth for indexes 0..2 only (prefetch 3), then 3 after item 0 ends', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0, 0, 0, 0]))
    expect(h.synth.texts()).toEqual(['s0', 's1', 's2'])
    h.synth.resolve('s1'); h.synth.resolve('s2')
    await h.reach('s0')
    expect(h.synth.texts()).toEqual(['s0', 's1', 's2'])
    await h.finish()
    expect(h.synth.texts()).toEqual(['s0', 's1', 's2', 's3'])
  })

  test('normal read: loading -> playing, onSentence 0..4 in order, idle after the last item', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0, 1, 1, 2]))
    expect(h.c.state).toMatchObject({ status: 'loading', index: 0, total: 5, voice: 'Aria', speed: 1 })
    for (let i = 0; i < 5; i++) {
      for (const call of h.synth.calls) call.resolve() // keep prefetch ahead of playback
      await h.reach(`s${i}`)
      expect(h.c.state).toMatchObject({ status: 'playing', index: i })
      await h.finish()
    }
    expect(h.sentences).toEqual([0, 1, 2, 3, 4])
    expect(h.statuses()).toEqual(['loading', 'playing', 'idle'])
    expect(h.c.state).toMatchObject({ status: 'idle', index: 0 })
    expect(h.player.labels()).toEqual(['s0|Aria', 's1|Aria', 's2|Aria', 's3|Aria', 's4|Aria'])
  })

  test('pause() while loading, then the synth resolves: player not started until resume()', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0, 0]))
    h.c.pause()
    expect(h.c.state.status).toBe('paused')
    h.synth.resolve('s0')
    await flush()
    expect(h.player.plays).toHaveLength(0)
    expect(h.sentences).toEqual([])
    h.c.resume()
    await flush()
    expect(h.player.plays).toHaveLength(1)
    expect(h.c.state.status).toBe('loading')
    h.player.last().start()
    await flush()
    expect(h.c.state.status).toBe('playing')
    expect(h.sentences).toEqual([0])
  })

  test('pause then resume while still loading does not play the sentence twice', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0]))
    h.c.pause()
    h.c.resume()
    h.synth.resolve('s0')
    await flush()
    expect(h.player.plays).toHaveLength(1)
  })

  test('next() at the last item -> idle; prev() at index 0 -> onSentence(0) again', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0, 0]))
    await h.reach('s0')
    h.c.prev()
    await h.reach('s0')
    expect(h.sentences).toEqual([0, 0])
    expect(h.c.state.index).toBe(0)
    h.c.jump(2)
    await h.reach('s2')
    h.c.next()
    await flush()
    expect(h.c.state).toMatchObject({ status: 'idle', index: 0 })
    expect(h.sentences).toEqual([0, 0, 2])
  })

  test('nextParagraph()/prevParagraph() land on the first index of the right paragraph ([0,0,1,1,2])', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0, 1, 1, 2]))
    await h.reach('s0')
    h.c.nextParagraph()
    await h.reach('s2')
    expect(h.c.state.index).toBe(2)
    h.c.prevParagraph() // already at the start of paragraph 1 -> start of paragraph 0
    await h.reach('s0')
    expect(h.c.state.index).toBe(0)
    h.c.prevParagraph() // start of the first paragraph -> stays at 0
    await h.reach('s0')
    h.c.jump(3)
    await h.reach('s3')
    h.c.prevParagraph() // mid paragraph 1 -> start of paragraph 1
    await h.reach('s2')
    expect(h.c.state.index).toBe(2)
    h.c.jump(3)
    await h.reach('s3')
    h.c.nextParagraph()
    await h.reach('s4')
    expect(h.c.state.index).toBe(4)
    h.c.nextParagraph() // no further paragraph -> end
    await flush()
    expect(h.c.state).toMatchObject({ status: 'idle', index: 0 })
    expect(h.sentences).toEqual([0, 2, 0, 0, 3, 2, 3, 4])
  })

  test('setSpeed(2) mid-sentence only changes the rate', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0, 0]))
    await h.reach('s0')
    h.c.setSpeed(2)
    await flush()
    expect(h.player.rates.at(-1)).toBe(2)
    expect(h.sentences).toEqual([0])
    expect(h.player.plays).toHaveLength(1)
    expect(h.c.state).toMatchObject({ status: 'playing', speed: 2 })
    await h.finish()
    await h.reach('s1')
    expect(h.player.last().rate).toBe(2) // next sentence uses the new speed
  })

  test('setSpeed clamps to [0.5, 3] and maps NaN to 1', () => {
    const h = setup()
    h.c.setSpeed(10)
    expect(h.c.state.speed).toBe(3)
    h.c.setSpeed(0.1)
    expect(h.c.state.speed).toBe(0.5)
    h.c.setSpeed(Number.NaN)
    expect(h.c.state.speed).toBe(1)
    expect(h.player.rates).toEqual([3, 0.5, 1])
  })

  test("setVoice('Hadley') mid-sentence: cached old-voice item 1 is discarded and items 1+ use Hadley", async () => {
    const h = setup()
    h.c.read(makeItems([0, 0, 0, 0, 0]))
    h.synth.resolve('s1') // item 1 already cached with the old voice
    await h.reach('s0')
    const old2 = h.synth.callsFor('s2')[0]!
    h.c.setVoice('Hadley')
    expect(h.c.state.voice).toBe('Hadley')
    expect(old2.signal.aborted).toBe(true) // in-flight old-voice prefetch aborted
    expect(h.synth.calls.map((c) => `${c.text}|${c.voice}`)).toEqual([
      's0|Aria', 's1|Aria', 's2|Aria', 's1|Hadley', 's2|Hadley',
    ])
    expect(h.player.plays).toHaveLength(1) // current sentence untouched
    await h.finish()
    await h.reach('s1')
    await h.finish()
    await h.reach('s2')
    expect(h.player.labels()).toEqual(['s0|Aria', 's1|Hadley', 's2|Hadley'])
    expect(h.synth.callsFor('s3').map((c) => c.voice)).toEqual(['Hadley'])
  })

  test('resynthesize (another model): audio prepared ahead is made again, the current sentence is left', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0, 0, 0, 0]))
    h.synth.resolve('s1')
    await h.reach('s0')
    const old2 = h.synth.callsFor('s2')[0]!
    h.c.resynthesize()
    expect(old2.signal.aborted).toBe(true)
    expect(h.synth.texts()).toEqual(['s0', 's1', 's2', 's1', 's2'])
    expect(h.player.plays).toHaveLength(1)
  })

  test('synth rejecting item 2 with SynthError origin-blocked -> error, no retry, item 3 never played', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0, 0, 0, 0]))
    await h.reach('s0')
    await h.finish()
    await h.reach('s1')
    h.synth.reject('s2', new SynthError({ kind: 'origin-blocked', message: 'blocked', fix: 'set OLLAMA_ORIGINS' }))
    h.synth.resolve('s3')
    await flush()
    expect(h.c.state.status).toBe('playing') // not needed yet
    await h.finish()
    expect(h.c.state.status).toBe('error')
    expect(h.c.state.error?.kind).toBe('origin-blocked')
    expect(h.c.state.index).toBe(2)
    await flush()
    expect(h.synth.callsFor('s2')).toHaveLength(1)
    expect(h.player.labels()).toEqual(['s0|Aria', 's1|Aria'])
    expect(h.sentences).toEqual([0, 1])
  })

  test('a plain Error from synth becomes synthesis-failed', async () => {
    const h = setup()
    h.c.read(makeItems([0]))
    h.synth.reject('s0', new Error('boom'))
    await flush()
    expect(h.c.state.error).toEqual({ kind: 'synthesis-failed', message: 'boom' })
  })

  test('prefetch rejection for index 3 does not interrupt 1 or 2, becomes error when 3 is reached', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0, 0, 0, 0]))
    await h.reach('s0')
    await h.finish()
    expect(h.synth.texts()).toContain('s3')
    h.synth.reject('s3', new SynthError({ kind: 'unreachable', message: 'down' }))
    await flush()
    await h.reach('s1')
    expect(h.c.state).toMatchObject({ status: 'playing', index: 1 })
    await h.finish()
    await h.reach('s2')
    expect(h.c.state).toMatchObject({ status: 'playing', index: 2 })
    await h.finish()
    expect(h.c.state).toMatchObject({ status: 'error', index: 3, error: { kind: 'unreachable' } })
    expect(h.sentences).toEqual([0, 1, 2])
    expect(h.synth.callsFor('s3')).toHaveLength(1)
  })

  test('after an error, resume() retries the failed sentence exactly once', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0]))
    h.synth.reject('s0', new SynthError({ kind: 'unreachable', message: 'down' }))
    await flush()
    expect(h.c.state.status).toBe('error')
    h.c.resume()
    expect(h.c.state).toMatchObject({ status: 'loading', index: 0 })
    expect(h.c.state.error).toBeUndefined()
    expect(h.synth.callsFor('s0')).toHaveLength(2)
    h.synth.reject('s0', new SynthError({ kind: 'unreachable', message: 'still down' }))
    await flush()
    expect(h.c.state.status).toBe('error')
    expect(h.synth.callsFor('s0')).toHaveLength(2) // no automatic retry
    h.c.toggle() // toggle after an error is also a deliberate retry
    expect(h.synth.callsFor('s0')).toHaveLength(3)
    await h.reach('s0')
    expect(h.c.state.status).toBe('playing')
  })

  test('restore(items, 3) -> paused at 3 with zero synth calls; resume() synthesizes index 3', async () => {
    const h = setup()
    h.c.restore(makeItems([0, 0, 0, 0, 0]), 3)
    expect(h.c.state).toMatchObject({ status: 'paused', index: 3, total: 5 })
    expect(h.synth.calls).toHaveLength(0)
    expect(h.sentences).toEqual([])
    h.c.resume()
    expect(h.synth.texts()[0]).toBe('s3')
    await h.reach('s3')
    expect(h.sentences).toEqual([3])
    expect(h.c.state.status).toBe('playing')
  })

  test('restore clamps the index', () => {
    const h = setup()
    h.c.restore(makeItems([0, 0]), 9)
    expect(h.c.state).toMatchObject({ status: 'paused', index: 1 })
    h.c.restore(makeItems([0, 0]), -4)
    expect(h.c.state.index).toBe(0)
  })

  test('stop() during a pending synth: signal aborted and the late blob is never played', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0, 0]))
    const signals = h.synth.calls.map((c) => c.signal)
    h.c.stop()
    expect(signals.every((s) => s.aborted)).toBe(true)
    expect(h.c.state).toMatchObject({ status: 'idle', index: 0 })
    h.synth.resolve('s0')
    await flush()
    expect(h.player.plays).toHaveLength(0)
    expect(h.sentences).toEqual([])
  })

  test('stop() while playing stops the player and ignores the aborted ended', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0]))
    await h.reach('s0')
    h.c.stop()
    await flush()
    expect(h.player.stops).toBe(1)
    expect(h.c.state).toMatchObject({ status: 'idle', index: 0 })
    expect(h.c.state.error).toBeUndefined()
  })

  test('stale results after read() of a new document never play (generation guard)', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0], 'a'))
    h.c.read(makeItems([0, 0], 'b'))
    h.synth.resolve('a0')
    await flush()
    expect(h.player.plays).toHaveLength(0)
    await h.reach('b0')
    expect(h.player.labels()).toEqual(['b0|Aria'])
    expect(h.c.state).toMatchObject({ status: 'playing', index: 0, total: 2 })
  })

  test('stale started/ended from a replaced sentence are ignored', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0, 0]))
    h.synth.resolve('s0')
    await flush()
    const first = h.player.last()
    h.c.jump(2)
    first.start()
    await flush()
    expect(h.sentences).toEqual([])
    await h.reach('s2')
    expect(h.sentences).toEqual([2])
  })

  test('toggle/pause/resume sequencing', async () => {
    const h = setup()
    h.c.toggle() // idle: no-op
    expect(h.c.state.status).toBe('idle')
    h.c.read(makeItems([0, 0]))
    await h.reach('s0')
    h.c.toggle()
    expect(h.c.state.status).toBe('paused')
    expect(h.player.pauses).toBe(1)
    h.c.pause() // already paused: no-op
    expect(h.player.pauses).toBe(1)
    h.c.toggle()
    expect(h.c.state.status).toBe('playing')
    expect(h.player.resumes).toBe(1)
    expect(h.player.plays).toHaveLength(1) // resumed, not restarted
    expect(h.sentences).toEqual([0])
    h.c.resume() // already playing: no-op
    expect(h.player.resumes).toBe(1)
    h.c.pause()
    h.c.resume()
    expect(h.player.pauses).toBe(2)
    expect(h.player.resumes).toBe(2)
    await h.finish()
    await h.reach('s1')
    expect(h.sentences).toEqual([0, 1])
  })

  test('jump while paused starts playing the target', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0, 0, 0]))
    await h.reach('s0')
    h.c.pause()
    h.c.jump(3)
    expect(h.player.stops).toBe(1)
    await h.reach('s3')
    expect(h.c.state).toMatchObject({ status: 'playing', index: 3 })
    h.c.jump(99) // out of range: ignored
    h.c.jump(-1)
    expect(h.c.state).toMatchObject({ status: 'playing', index: 3 })
  })

  test('next() while paused starts playing the next sentence', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0, 0]))
    await h.reach('s0')
    h.c.pause()
    h.c.next()
    await h.reach('s1')
    expect(h.c.state).toMatchObject({ status: 'playing', index: 1 })
  })

  test('every public method is safe in any state', async () => {
    const h = setup()
    const all = (c: PlaybackController) => {
      c.toggle(); c.pause(); c.resume(); c.next(); c.prev(); c.nextParagraph(); c.prevParagraph()
      c.jump(0); c.setVoice('X'); c.setSpeed(1.5); c.stop()
    }
    expect(() => all(h.c)).not.toThrow()
    h.c.read([])
    expect(h.c.state).toMatchObject({ status: 'idle', total: 0 })
    expect(() => all(h.c)).not.toThrow()
    h.c.restore(makeItems([0]), 0)
    expect(() => all(h.c)).not.toThrow()
    await flush()
  })

  test('state getter returns a copy and identical states are not re-emitted', () => {
    const h = setup()
    const s = h.c.state
    s.index = 42
    expect(h.c.state.index).toBe(0)
    h.c.setVoice('Aria')
    h.c.setSpeed(1)
    expect(h.states).toHaveLength(0)
    h.c.setSpeed(1.25)
    expect(h.states).toHaveLength(1)
  })
  test('ended arriving after pause() does not start the next sentence; resume() plays it once', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0, 0]))
    await h.reach('s0')
    h.synth.resolve('s1')
    h.c.pause()
    await h.finish() // the audio element's queued `ended` fires after the pause
    expect(h.player.plays).toHaveLength(1)
    expect(h.c.state).toMatchObject({ status: 'paused', index: 1 })
    expect(h.states.at(-1)).toMatchObject({ status: 'paused', index: 1 })
    expect(h.sentences).toEqual([0])
    h.c.resume()
    await flush()
    expect(h.player.labels()).toEqual(['s0|Aria', 's1|Aria'])
    h.player.last().start()
    await flush()
    expect(h.c.state).toMatchObject({ status: 'playing', index: 1 })
    expect(h.sentences).toEqual([0, 1])
    expect(h.player.plays).toHaveLength(2)
  })

  test('ended after pause() on the last sentence finishes the document; resume() is then a safe no-op', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0]))
    await h.reach('s0')
    await h.finish()
    await h.reach('s1')
    h.c.pause()
    await h.finish()
    expect(h.c.state).toMatchObject({ status: 'idle', index: 0 })
    expect(h.player.plays).toHaveLength(2)
    expect(() => h.c.resume()).not.toThrow()
    await flush()
    expect(h.player.plays).toHaveLength(2)
    expect(h.c.state.status).toBe('idle')
  })

  test('pause in the gap between sentences (next blob pending): nothing starts until resume()', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0, 0]))
    await h.reach('s0')
    await h.finish()
    expect(h.c.state).toMatchObject({ status: 'loading', index: 1 })
    h.c.pause()
    h.synth.resolve('s1')
    await flush()
    expect(h.player.plays).toHaveLength(1)
    h.c.resume()
    await flush()
    expect(h.player.labels()).toEqual(['s0|Aria', 's1|Aria'])
  })

  test('a late old-voice blob arriving after setVoice never plays', async () => {
    const h = setup()
    h.c.read(makeItems([0, 0, 0]))
    await h.reach('s0')
    const old1 = h.synth.callsFor('s1')[0]!
    h.c.setVoice('Hadley')
    old1.resolve() // late result for the aborted request
    await flush()
    await h.finish()
    expect(h.player.plays).toHaveLength(1) // s1|Hadley still pending
    await h.reach('s1')
    expect(h.player.labels()).toEqual(['s0|Aria', 's1|Hadley'])
  })

  test('next() with a player whose ended resolves after stop() does not double-advance', async () => {
    const h = setup({ stopResolvesEnded: true })
    h.c.read(makeItems([0, 0, 0, 0]))
    await h.reach('s0')
    h.c.next()
    await flush()
    await h.reach('s1')
    expect(h.player.labels()).toEqual(['s0|Aria', 's1|Aria'])
    expect(h.c.state).toMatchObject({ status: 'playing', index: 1 })
    expect(h.sentences).toEqual([0, 1])
  })

  test.each([['str', 'str'], [undefined, 'undefined']])('synth rejecting with non-Error %p -> synthesis-failed', async (reason, message) => {
    const h = setup()
    h.c.read(makeItems([0]))
    h.synth.reject('s0', reason)
    await flush()
    expect(h.c.state).toMatchObject({ status: 'error', error: { kind: 'synthesis-failed', message } })
  })
})

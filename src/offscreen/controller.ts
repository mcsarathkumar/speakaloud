import type { ErrorInfo, PlaybackState, SentenceItem } from '../shared/types'

export interface Synth { synthesize(text: string, voice: string, signal: AbortSignal): Promise<Blob> }
export interface PlayHandle { started: Promise<void>; ended: Promise<void> } // ended rejects with an AbortError after stop()
export interface Player { play(blob: Blob, rate: number): PlayHandle; pause(): void; resume(): void; setRate(rate: number): void; stop(): void }

export interface ControllerDeps {
  synth: Synth
  player: Player
  voice: string
  speed: number
  prefetch?: number // default 3
  onState(s: PlaybackState): void
  onSentence(index: number): void
}

type Result = { ok: true; blob: Blob } | { ok: false; err: unknown }

// One synthesis request for one sentence index. `done` never rejects; the outcome lands in `result`,
// so a prefetch failure is cached and only surfaces when playback reaches that sentence.
interface Entry { index: number; ctrl: AbortController; done: Promise<void>; result?: Result }

const MIN_SPEED = 0.5
const MAX_SPEED = 3

function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 1
  return Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed))
}

function isAbort(err: unknown): boolean {
  return (err as { name?: unknown } | null)?.name === 'AbortError'
}

function toErrorInfo(err: unknown): ErrorInfo {
  const info = (err as { info?: ErrorInfo } | null)?.info
  if (info && typeof info.kind === 'string') return { ...info }
  const message = (err as { message?: unknown } | null)?.message
  return { kind: 'synthesis-failed', message: String(message ?? err) }
}

/**
 * Pure playback state machine: sentence queue, prefetching, navigation and error handling.
 * No chrome.*, DOM or timers; audio and synthesis are injected.
 *
 * Staleness: `run` is bumped whenever a new sentence attempt starts or playback is reset
 * (read/stop/jump/next/prev/…/error/end). Every async continuation (synth result, `started`,
 * `ended`) captures the run it belongs to and is ignored if the run has moved on.
 */
export class PlaybackController {
  private readonly d: ControllerDeps
  private readonly prefetch: number
  private items: SentenceItem[] = []
  private st: PlaybackState
  private last: PlaybackState
  private run = 0
  private cache = new Map<number, Entry>()
  private playerActive = false // player.play() was called for the current sentence and it hasn't ended
  private started = false // the current sentence's `started` has resolved
  private announce = false // the next emit goes out even when nothing observable changed (read/restore)

  constructor(d: ControllerDeps) {
    this.d = d
    this.prefetch = Math.max(1, Math.floor(d.prefetch ?? 3) || 1)
    this.st = { status: 'idle', index: 0, total: 0, voice: d.voice, speed: clampSpeed(d.speed) }
    this.last = { ...this.st }
  }

  get state(): PlaybackState {
    return { ...this.st, ...(this.st.error ? { error: { ...this.st.error } } : {}) }
  }

  read(items: SentenceItem[], startIndex = 0): void {
    this.reset()
    this.announce = true // a new read always reports its state, even one equal to the last (a rebuilt document)
    this.items = [...items]
    if (this.items.length === 0) { this.set({ status: 'idle', index: 0, total: 0, error: undefined }); return }
    // Not emitted on its own: startSentence() emits the combined loading/playing state.
    this.patch({ total: this.items.length, index: this.clampIndex(startIndex), error: undefined })
    this.startSentence()
  }

  // Rehydrate after the offscreen document was recreated: paused at `index`, nothing synthesized yet.
  restore(items: SentenceItem[], index: number): void {
    this.reset()
    this.announce = true
    this.items = [...items]
    if (this.items.length === 0) { this.set({ status: 'idle', index: 0, total: 0, error: undefined }); return }
    this.set({ status: 'paused', total: this.items.length, index: this.clampIndex(index), error: undefined })
  }

  toggle(): void {
    const s = this.st.status
    if (s === 'loading' || s === 'playing') this.pause()
    else if (s === 'paused' || s === 'error') this.resume() // after an error, toggle is a deliberate retry
  }

  pause(): void {
    const s = this.st.status
    if (s !== 'loading' && s !== 'playing') return
    // If nothing is playing yet (still loading), the pending synth continuation sees status !== 'loading'
    // and does not start; resume() starts the sentence afresh from the cache.
    if (this.playerActive) this.safe(() => this.d.player.pause())
    this.set({ status: 'paused' })
  }

  resume(): void {
    const s = this.st.status
    if (s === 'paused' && this.playerActive) {
      this.safe(() => this.d.player.resume())
      this.set({ status: this.started ? 'playing' : 'loading' })
    } else if ((s === 'paused' || s === 'error') && this.items.length > 0) {
      this.patch({ error: undefined })
      this.startSentence() // an error retry re-attempts the failed sentence exactly once
    }
  }

  stop(): void {
    this.reset()
    this.set({ status: 'idle', index: 0, error: undefined })
  }

  next(): void {
    if (!this.navigable()) return
    if (this.st.index + 1 >= this.items.length) this.finish()
    else this.goTo(this.st.index + 1)
  }

  prev(): void {
    if (!this.navigable()) return
    this.goTo(Math.max(0, this.st.index - 1)) // at 0: restart sentence 0
  }

  nextParagraph(): void {
    if (!this.navigable()) return
    const p = this.items[this.st.index]!.paragraph
    const j = this.items.findIndex((it, k) => k > this.st.index && it.paragraph > p)
    if (j < 0) this.finish()
    else this.goTo(j)
  }

  prevParagraph(): void {
    if (!this.navigable()) return
    const start = this.paragraphStart(this.st.index)
    if (start !== this.st.index) this.goTo(start)
    else if (start > 0) this.goTo(this.paragraphStart(start - 1))
    else this.goTo(0)
  }

  // Jump always starts playing (also from paused/idle/error) as long as a document is loaded.
  jump(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.items.length) return
    this.goTo(index)
  }

  setVoice(voice: string): void {
    if (typeof voice !== 'string' || voice === this.st.voice) return
    this.set({ voice })
    this.resynthesize()
  }

  /** Voice or model changed: the current sentence keeps its audio; everything after it is made again. */
  resynthesize(): void {
    for (const [k, e] of this.cache) if (k > this.st.index) this.drop(e)
    if (this.st.status === 'loading' || this.st.status === 'playing') {
      const end = Math.min(this.items.length, this.st.index + this.prefetch)
      for (let k = this.st.index + 1; k < end; k++) this.ensure(k)
    }
  }

  setSpeed(speed: number): void {
    const v = clampSpeed(speed)
    this.safe(() => this.d.player.setRate(v)) // rate change only; never restarts the sentence
    this.set({ speed: v })
  }

  // ---- internals ----

  private navigable(): boolean {
    const s = this.st.status
    return this.items.length > 0 && s !== 'idle'
  }

  private paragraphStart(i: number): number {
    const p = this.items[i]!.paragraph
    let k = i
    while (k > 0 && this.items[k - 1]!.paragraph === p) k--
    return k
  }

  private clampIndex(i: number): number {
    const n = Number.isFinite(i) ? Math.floor(i) : 0
    return Math.min(this.items.length - 1, Math.max(0, n))
  }

  private goTo(index: number): void {
    this.stopPlayer()
    this.patch({ index, error: undefined })
    this.startSentence()
  }

  // Abort all work, stop audio, invalidate every pending continuation. Does not emit.
  private reset(): void {
    this.run++
    for (const e of [...this.cache.values()]) this.drop(e)
    this.stopPlayer()
  }

  private finish(): void {
    this.reset()
    this.set({ status: 'idle', index: 0, error: undefined })
  }

  private fail(err: unknown): void {
    this.reset() // drops prefetched audio too; resume()/jump() re-synthesize
    this.set({ status: 'error', error: toErrorInfo(err) })
  }

  private stopPlayer(): void {
    if (this.playerActive) this.safe(() => this.d.player.stop())
    this.playerActive = false
    this.started = false
  }

  private drop(e: Entry): void {
    e.ctrl.abort()
    if (this.cache.get(e.index) === e) this.cache.delete(e.index)
  }

  private ensure(i: number): Entry {
    const have = this.cache.get(i)
    if (have) return have
    const ctrl = new AbortController()
    const entry: Entry = { index: i, ctrl, done: Promise.resolve() }
    let p: Promise<Blob>
    try {
      p = this.d.synth.synthesize(this.items[i]!.text, this.st.voice, ctrl.signal)
    } catch (err) {
      p = Promise.reject(err)
    }
    entry.done = Promise.resolve(p).then(
      (blob) => { entry.result = { ok: true, blob } },
      (err) => { entry.result = { ok: false, err } },
    )
    this.cache.set(i, entry)
    return entry
  }

  // Keep exactly the window [i, i + prefetch) cached/in flight; abort anything outside it.
  private fillWindow(i: number): void {
    const end = Math.min(this.items.length, i + this.prefetch)
    for (const [k, e] of this.cache) if (k < i || k >= end) this.drop(e)
    for (let k = i; k < end; k++) this.ensure(k)
  }

  private startSentence(): void {
    const run = ++this.run
    const i = this.st.index
    this.started = false
    this.fillWindow(i)
    const entry = this.cache.get(i)!
    // Blob already prefetched: play now; status stays 'playing' between sentences.
    if (entry.result) { this.begin(run, entry); this.emit(); return }
    this.set({ status: 'loading' })
    void entry.done.then(() => {
      // Stale, or paused while loading: leave the result cached for resume().
      if (run !== this.run || this.st.status !== 'loading') return
      this.begin(run, entry)
    })
  }

  private begin(run: number, entry: Entry): void {
    const i = entry.index
    const r = entry.result!
    if (this.cache.get(i) === entry) this.cache.delete(i) // consumed
    if (!r.ok) {
      if (isAbort(r.err) && entry.ctrl.signal.aborted) return // our own abort is not an error
      this.fail(r.err)
      return
    }
    if (this.st.status !== 'playing') this.set({ status: 'loading' })
    let h: PlayHandle
    try {
      h = this.d.player.play(r.blob, this.st.speed)
    } catch (err) {
      this.fail(err)
      return
    }
    this.playerActive = true
    Promise.resolve(h.started).then(
      () => {
        if (run !== this.run) return
        this.started = true
        if (this.st.status === 'loading') this.set({ status: 'playing' })
        this.d.onSentence(i)
      },
      (err) => this.playbackError(run, err),
    )
    Promise.resolve(h.ended).then(
      () => {
        if (run !== this.run) return
        this.playerActive = false
        this.started = false
        // End of document wins even if paused: the last sentence finished, so we go idle at 0.
        if (i + 1 >= this.items.length) { this.finish(); return }
        // A real <audio> can deliver a queued `ended` after pause(): honour the pause. Move to the
        // next index but start nothing; resume() takes the startSentence() path (playerActive=false).
        if (this.st.status === 'paused') { this.set({ index: i + 1 }); return }
        this.patch({ index: i + 1 })
        this.startSentence()
      },
      (err) => this.playbackError(run, err), // AbortError after stop() is swallowed here
    )
  }

  private playbackError(run: number, err: unknown): void {
    if (run !== this.run || isAbort(err)) return
    this.playerActive = false
    this.fail(err)
  }

  private safe(fn: () => void): void {
    try { fn() } catch { /* player failures must not break the state machine */ }
  }

  private set(patch: Partial<PlaybackState>): void {
    this.patch(patch)
    this.emit()
  }

  // Mutate without emitting; the caller emits once the transition is complete.
  private patch(patch: Partial<PlaybackState>): void {
    const next: PlaybackState = { ...this.st, ...patch }
    if (next.error === undefined) delete next.error
    this.st = next
  }

  // Emit only if something observable changed since the last emission (or a read/restore must announce its state:
  // listeners reset their position on evt/doc and take it back from this state).
  private emit(): void {
    const next = this.st
    const a = this.last
    const forced = this.announce
    this.announce = false
    const same = !forced && a.status === next.status && a.index === next.index && a.total === next.total &&
      a.voice === next.voice && a.speed === next.speed &&
      a.error?.kind === next.error?.kind && a.error?.message === next.error?.message && a.error?.fix === next.error?.fix
    if (same) return
    this.last = { ...next }
    this.d.onState(this.state)
  }
}

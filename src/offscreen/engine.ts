import { SynthError } from '../ollama/client'
import type { PlayHandle, Player } from './controller'
import { speechBounds } from './wav-speech'

type PitchAudio = HTMLAudioElement & { webkitPreservesPitch?: boolean; mozPreservesPitch?: boolean }

/** Where the playing audio is, as of `at` (ms since the epoch). Times are in seconds of audio. */
export interface EngineTiming {
  duration: number | null
  position: number
  rate: number
  at: number
  playing: boolean
  speechStart?: number
  speechEnd?: number
}

/** The media events that change what a timing says. One timing per event, never one per frame. */
const TIMING_EVENTS = ['playing', 'pause', 'ratechange', 'seeked', 'durationchange'] as const

interface Active {
  /** Settle both promises with `err` (no-op once settled) and release the element and URL. */
  fail(err: unknown): void
}

function isAbort(err: unknown): boolean {
  return (err as { name?: unknown } | null)?.name === 'AbortError'
}

/**
 * A rejected play(). NotAllowedError is Chrome's autoplay policy, not Ollama: it gets its own message so the
 * "Restart Ollama" fix is not shown (Chrome lets extension offscreen documents play without a gesture, see
 * tests/e2e/autoplay-policy.spec.ts, so this is a safety net).
 */
function playFailure(err: unknown): Error {
  if ((err as { name?: unknown } | null)?.name === 'NotAllowedError') {
    return new SynthError({
      kind: 'synthesis-failed',
      message: 'Chrome blocked audio playback.',
      fix: 'Press Retry (or Alt+A) to try again. If Chrome keeps blocking it, report it with your Chrome version: the extension expects Chrome to let its offscreen page play audio without a click.',
    })
  }
  return new Error(`Audio playback failed: ${String((err as Error)?.message ?? err)}`)
}

/**
 * The single `<audio>` element of the offscreen document. Plays one fully buffered WAV Blob at a time.
 * `ended` rejects with an AbortError only after stop() (or a superseding play()); media errors reject
 * `started`/`ended` with a plain Error so the controller reports synthesis-failed.
 */
export class AudioEngine implements Player {
  readonly audio: PitchAudio
  /** Told about the active play only: never about a finished, stopped or superseded one. */
  onTiming: ((t: EngineTiming) => void) | null = null
  private readonly now: () => number
  private active: Active | null = null
  private muted = false

  constructor(doc: Document = document, now: () => number = Date.now) {
    this.now = now
    this.audio = doc.createElement('audio') as PitchAudio
    this.keepPitch()
  }

  play(blob: Blob, rate: number): PlayHandle {
    this.abortActive()
    const a = this.audio
    const url = URL.createObjectURL(blob)
    let resolveStarted!: () => void
    let resolveEnded!: () => void
    let rejectStarted!: (e: unknown) => void
    let rejectEnded!: (e: unknown) => void
    const started = new Promise<void>((res, rej) => { resolveStarted = res; rejectStarted = rej })
    const ended = new Promise<void>((res, rej) => { resolveEnded = res; rejectEnded = rej })
    // Callers may not observe both handles; never leave an unhandled rejection behind.
    started.catch(() => {})
    ended.catch(() => {})

    let done = false
    let speech: { speechStart: number; speechEnd: number } | undefined
    const onTiming = () => this.emitTiming(speech)
    const release = () => {
      done = true
      a.removeEventListener('playing', onPlaying)
      a.removeEventListener('ended', onEnded)
      a.removeEventListener('error', onError)
      for (const type of TIMING_EVENTS) a.removeEventListener(type, onTiming)
      URL.revokeObjectURL(url)
      if (this.active === handle) this.active = null
    }
    const onPlaying = () => resolveStarted()
    const onEnded = () => {
      if (done) return
      release()
      resolveStarted()
      resolveEnded()
    }
    const fail = (err: unknown) => {
      if (done) return
      release()
      rejectStarted(err)
      rejectEnded(err)
    }
    const onError = () => {
      const code = a.error?.code
      fail(new Error(`Audio playback failed${code !== undefined ? ` (media error ${code})` : ''}.`))
    }
    const handle: Active = { fail }
    this.active = handle

    a.addEventListener('playing', onPlaying)
    a.addEventListener('ended', onEnded)
    a.addEventListener('error', onError)
    for (const type of TIMING_EVENTS) a.addEventListener(type, onTiming)
    a.src = url
    // Setting src runs the load algorithm, which resets playbackRate to defaultPlaybackRate: set both now.
    this.applyRate(rate)
    a.muted = this.muted
    this.startElement(handle)
    // Off the playback path: bounds that cannot be computed only leave the timings without them.
    void blob.arrayBuffer()
      .then((buffer) => {
        const bounds = speechBounds(new Uint8Array(buffer))
        if (!bounds || done) return
        speech = { speechStart: bounds.start, speechEnd: bounds.end }
        onTiming()
      })
      .catch(() => {})
    return { started, ended }
  }

  pause(): void {
    this.audio.pause()
  }

  resume(): void {
    if (this.active) this.startElement(this.active)
  }

  setRate(rate: number): void {
    this.applyRate(rate)
  }

  /** Mutes or unmutes the audio, now and for every later play(). Never pauses or restarts playback. */
  setMuted(muted: boolean): void {
    this.muted = muted
    this.audio.muted = muted
  }

  stop(): void {
    this.audio.pause()
    this.abortActive()
  }

  private emitTiming(speech: { speechStart: number; speechEnd: number } | undefined): void {
    const a = this.audio
    this.onTiming?.({
      duration: Number.isFinite(a.duration) ? a.duration : null,
      position: a.currentTime,
      rate: a.playbackRate,
      at: this.now(),
      playing: !a.paused,
      ...speech,
    })
  }

  private abortActive(): void {
    const h = this.active
    if (!h) return
    h.fail(new DOMException('Aborted', 'AbortError'))
    this.audio.removeAttribute('src')
    try { this.audio.load() } catch { /* nothing loaded */ }
  }

  private startElement(h: Active): void {
    let p: Promise<void> | undefined
    try {
      p = this.audio.play()
    } catch (err) {
      h.fail(playFailure(err))
      return
    }
    // An AbortError here means play() was interrupted by pause()/stop()/a new src; not a failure.
    Promise.resolve(p).catch((err) => {
      if (!isAbort(err)) h.fail(playFailure(err))
    })
  }

  private applyRate(rate: number): void {
    this.audio.defaultPlaybackRate = rate
    this.audio.playbackRate = rate
    this.keepPitch()
  }

  private keepPitch(): void {
    const a = this.audio
    a.preservesPitch = true
    a.webkitPreservesPitch = true
    a.mozPreservesPitch = true
  }
}

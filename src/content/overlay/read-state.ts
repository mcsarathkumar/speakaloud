// What the layer knows about its tab's read, built from the events the worker relays.
import type { Timing } from '../../highlight/word-timing'
import type { PlaybackEvent } from '../../shared/messages'
import type { PlaybackStatus } from '../../shared/types'
import type { ReaderDoc } from '../../text/extract'

export interface ReadState {
  /** The extraction the read was made from; kept after the read is over. */
  read: ReaderDoc | null
  status: PlaybackStatus
  total: number
  /** The sentence being read (evt/sentence). */
  current: number | null
  timing: Timing | null
  /** Why the last read failed. */
  notice: string | null
}

export const newReadState = (): ReadState =>
  ({ read: null, status: 'idle', total: 0, current: null, timing: null, notice: null })

/** A read is loaded: loading, playing, paused, or stopped by an error mid-read. */
export const isLoaded = ({ status, total }: ReadState): boolean =>
  status === 'loading' || status === 'playing' || status === 'paused' || (status === 'error' && total > 0)

/**
 * A new read's extraction. It is loading from here on: what the read before it may still send names sentences of
 * another document, and no sentence is taken while loading (the audio document says 'playing' before each first one).
 */
export function startRead(s: ReadState, read: ReaderDoc): void {
  Object.assign(s, { read, status: 'loading', notice: null, current: null, timing: null })
}

/** The read is over and not ours to control any more. */
export function forgetRead(s: ReadState): void {
  Object.assign(s, { status: 'idle', total: 0, current: null, timing: null, notice: null })
}

/**
 * What an event changed, for the layer to draw: the word box, a new sentence, only the controls, a read that stopped
 * (nothing is marked or followed any more), a new document, or everything.
 */
export type Change = 'word' | 'sentence' | 'controls' | 'stopped' | 'doc' | 'all' | null

export function applyEvent(s: ReadState, evt: PlaybackEvent): Change {
  if (evt.type === 'evt/timing') {
    const { type: _type, sourceTabId: _source, ...timing } = evt
    s.timing = timing
    return 'word'
  }
  if (evt.type === 'evt/sentence') {
    if (s.status === 'loading') return null
    s.current = evt.index
    return 'sentence'
  }
  if (evt.type === 'evt/doc') {
    s.timing = null
    s.notice = null
    return 'doc'
  }
  if (evt.type !== 'evt/state' || !evt.state) return null
  const { status, total, error } = evt.state
  if (status === 'error') {
    s.notice = error?.message ?? null
    // No sentences: a read that never started. Whatever is loaded here (and its bands) stays.
    if (!total) return 'controls'
  } else if (status !== 'idle' || s.status === 'error') {
    s.notice = null // a new read, or the failed one was stopped
  }
  s.status = status
  s.total = total
  if (status === 'loading') s.timing = null
  if (status !== 'idle' && status !== 'error') return 'all'
  s.current = null
  s.timing = null
  return 'stopped'
}

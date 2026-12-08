// The estimated current word of the sentence being read (word-timing.ts), drawn as a box over the reading band. A
// frame loop runs only while this sentence's audio plays; paused, the word is drawn once where the audio stands.
// Anything else (switched off, loading, idle, a timing of another sentence, no timing yet) clears the box. The box is
// redrawn only when the word changes (and once for each new timing); it never scrolls the page. `onWord` is told the
// same word, also while the box is switched off ("Scroll to listening" shows it).
import { useEffect, useMemo } from 'preact/hooks'
import { spokenWords, wordIndexAt, type Timing } from '../highlight/word-timing'
import type { PlaybackStatus } from '../shared/types'

export interface WordHighlightOptions {
  /** The highlight setting is on and the viewer draws words. */
  enabled: boolean
  /** The sentence being read (evt/sentence). */
  index: number
  status: PlaybackStatus
  /** The latest evt/timing of this tab's current read, or null. */
  timing: Timing | null
  /** The spoken text of sentence `index`. */
  text: string | undefined
  /** Draws the word [from, to) of that text. */
  draw(index: number, from: number, to: number): void
  clear(): void
  /** The word [from, to) of that text, or null when there is none to show. */
  onWord?(span: { from: number; to: number } | null): void
  now?: () => number
  raf?: (cb: () => void) => number
  cancelRaf?: (id: number) => void
}

export function useWordHighlight(o: WordHighlightOptions): void {
  const words = useMemo(() => (o.text === undefined ? null : spokenWords(o.text)), [o.text])

  const { enabled, index, status, timing } = o
  const now = o.now ?? (() => Date.now())
  const raf = o.raf ?? ((cb: () => void) => requestAnimationFrame(cb))
  const cancelRaf = o.cancelRaf ?? ((id: number) => cancelAnimationFrame(id))
  useEffect(() => {
    const live = status === 'playing' || status === 'paused'
    const known = live && !!timing && timing.index === index && !!words?.length
    if (!enabled || !known) o.clear()
    if (!known) o.onWord?.(null)
    if (!known || (!enabled && !o.onWord)) return
    // Paused, but the timing still says playing: it is older than the pause (or the audio document was closed), and
    // projecting it to now would run ahead of the audio. The box stays where it is until a paused timing comes.
    if (status === 'paused' && timing.playing) return
    let shown: number | null = null
    let frame: number | null = null
    const tick = () => {
      const w = wordIndexAt(words, timing, now())
      if (w !== null && w !== shown) {
        shown = w
        const { start: from, end: to } = words[w]!
        if (enabled) o.draw(index, from, to)
        o.onWord?.({ from, to })
      }
      frame = status === 'playing' ? raf(tick) : null
    }
    tick()
    return () => {
      if (frame !== null) cancelRaf(frame)
    }
  }, [enabled, index, status, timing, words])
}

// The estimated current word of the sentence being read (word-timing.ts), drawn as a box over the reading band. A
// frame loop runs only while this sentence's audio plays; paused, the word is drawn once where the audio stands.
// Anything else (switched off, loading, idle, a timing of another sentence, no timing yet) clears the box. The box is
// redrawn only when the word changes (and once for each new timing); it never scrolls the page.
import { useEffect, useMemo } from 'preact/hooks'
import { spokenWords, wordIndexAt, type Timing } from '../reader/word-timing'
import type { PlaybackStatus } from '../shared/types'
import type { PdfSentenceSpan } from './pdf-items'
import { spokenText } from './spoken-text'

export interface WordHighlightOptions {
  /** The highlight setting is on (and the sentence has a source to map words back to). */
  enabled: boolean
  /** The sentence being read (evt/sentence). */
  index: number
  status: PlaybackStatus
  /** The latest evt/timing of this tab's current read, or null. */
  timing: Timing | null
  /** The spoken text of sentence `index`, and its span. */
  text: string | undefined
  span: PdfSentenceSpan | undefined
  /** Draws the word [from, to) of the paragraph text of sentence `index`. */
  draw(index: number, from: number, to: number): void
  clear(): void
  now?: () => number
  raf?: (cb: () => void) => number
  cancelRaf?: (id: number) => void
}

export function useWordHighlight(o: WordHighlightOptions): void {
  const source = o.span?.source
  // Words of the spoken text, and where each spoken character is in the paragraph text. A span that does not speak
  // `text` (items and spans out of step) has no words.
  const words = useMemo(() => {
    if (!source || o.text === undefined) return null
    const spoken = spokenText(source.para.text, source.start, source.end, source.cuts)
    if (spoken.text !== o.text) return null
    return spokenWords(spoken.text).map((w) => {
      const from = spoken.offsets[w.start]!
      // A cut inside the word's range (a URL before its comma, "[12]" before its full stop): the box ends at the last
      // spoken character before the cut, never over the text that is not spoken.
      const cut = Math.min(...source.cuts.filter((c) => c.start > from && c.start <= spoken.offsets[w.end - 1]!).map((c) => c.start))
      let last = w.end - 1
      while (last > w.start && spoken.offsets[last]! >= cut) last--
      return { ...w, from, to: spoken.offsets[last]! + 1 }
    })
  }, [source, o.text])

  const { enabled, index, status, timing } = o
  const now = o.now ?? (() => Date.now())
  const raf = o.raf ?? ((cb: () => void) => requestAnimationFrame(cb))
  const cancelRaf = o.cancelRaf ?? ((id: number) => cancelAnimationFrame(id))
  useEffect(() => {
    const live = status === 'playing' || status === 'paused'
    if (!enabled || !live || !timing || timing.index !== index || !words?.length) {
      o.clear()
      return
    }
    // Paused, but the timing still says playing: it is older than the pause (or the audio document was closed), and
    // projecting it to now would run ahead of the audio. The box stays where it is until a paused timing comes.
    if (status === 'paused' && timing.playing) return
    let shown: number | null = null
    let frame: number | null = null
    const tick = () => {
      const w = wordIndexAt(words, timing, now())
      if (w !== null && w !== shown) {
        shown = w
        o.draw(index, words[w]!.from, words[w]!.to)
      }
      frame = status === 'playing' ? raf(tick) : null
    }
    tick()
    return () => {
      if (frame !== null) cancelRaf(frame)
    }
  }, [enabled, index, status, timing, words])
}

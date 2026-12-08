// The estimated current word. The TTS gives no word timings, so the speech of a sentence (its speech bounds when the
// offscreen found them, else the whole audio) is shared out over its words by weight: letters, digits (spoken as
// longer words), a currency prefix and the pause after punctuation. evt/timing carries the audio clock; between two
// timings it runs at the playback rate. An estimate: the box is close, not exact. Pure.
import type { PlaybackEvent } from '../shared/messages'

/** A spoken word, with the punctuation that follows it: [start, end) in the spoken text. */
export interface Word { start: number; end: number; weight: number }
export type Timing = Omit<Extract<PlaybackEvent, { type: 'evt/timing' }>, 'type' | 'sourceTabId'>

const LETTER = /\p{L}/u
const DIGIT = /\p{N}/u
const CURRENCY = new Set(['$', '€', '£', '₹'])
const SHORT_PAUSE = new Set([',', ';', ':'])
const LONG_PAUSE = new Set(['.', '?', '!', '–', '—'])
const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })

function letterWeight(s: string): number {
  let w = 0
  for (const ch of s) w += LETTER.test(ch) ? 1 : DIGIT.test(ch) ? 3 : 0
  return w
}

/**
 * The words of `text` (Intl.Segmenter word-like segments) with their weights: each letter 1, each digit 3 (number
 * separators 0), a currency prefix (Rs. $ € £ ₹, which starts the word) 6, and the punctuation that follows the word
 * (folded into it) 4 for , ; : and 8 for . ? ! – —. At least 2 each.
 */
export function spokenWords(text: string): Word[] {
  const segs = [...segmenter.segment(text)]
  const words: Word[] = []
  let prefix: number | null = null // where a currency prefix of the next word starts
  for (let k = 0; k < segs.length; k++) {
    const { segment, index, isWordLike } = segs[k]!
    if (isWordLike) {
      const next = segs[k + 1]
      // "Rs." before a number is a prefix of it (the segmenter splits "Rs", "." and "500").
      if (segment === 'Rs' && next?.segment === '.' && DIGIT.test(segs[k + 2]?.segment[0] ?? '')) {
        prefix = index
        k++
        continue
      }
      const start = prefix ?? index
      words.push({ start, end: index + segment.length, weight: letterWeight(segment) + (prefix === null ? 0 : 6) })
      prefix = null
      continue
    }
    if (CURRENCY.has(segment) && segs[k + 1]?.isWordLike) {
      prefix = index
      continue
    }
    const last = words.at(-1)
    if (!last || /^\s+$/u.test(segment)) continue
    for (const ch of segment) last.weight += SHORT_PAUSE.has(ch) ? 4 : LONG_PAUSE.has(ch) ? 8 : 0
    last.end = index + segment.length
  }
  for (const w of words) w.weight = Math.max(2, w.weight)
  return words
}

/** Seconds into the audio at `now` (ms, the clock of `t.at`), clamped to [0, duration]. */
export function audioTime(t: Timing, now: number): number {
  const time = t.position + (t.playing ? ((now - t.at) / 1000) * t.rate : 0)
  const max = t.duration !== null && Number.isFinite(t.duration) ? t.duration : Number.POSITIVE_INFINITY
  return Math.min(Math.max(time, 0), max)
}

/** The word being spoken at `now`; null without words or without a usable duration. */
export function wordIndexAt(words: Word[], t: Timing, now: number): number | null {
  const d = t.duration
  if (words.length === 0 || d === null || !Number.isFinite(d) || d <= 0) return null
  let from = t.speechStart ?? 0
  let to = t.speechEnd ?? d
  if (!(to > from)) [from, to] = [0, d] // bounds that make no sense: the whole audio
  const fraction = Math.min(Math.max((audioTime(t, now) - from) / (to - from), 0), 1 - 1e-9)
  const total = words.reduce((sum, w) => sum + w.weight, 0)
  const target = fraction * total
  let sum = 0
  for (let i = 0; i < words.length; i++) {
    sum += words[i]!.weight
    if (sum > target) return i
  }
  return words.length - 1
}

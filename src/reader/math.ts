// Pure reader maths: word counts, duration estimates, speed steps and the
// PDF auto speed-up. No DOM, no chrome.*, no UI imports.
//
// Speeds are manipulated as integer hundredths internally so repeated steps
// never accumulate floating point error. Non-finite inputs never throw and
// never leak NaN: a non-finite speed is treated as 1x, a non-finite or
// negative word count as 0.

export const SPEED_MIN = 0.5
export const SPEED_MAX = 3
export const SPEED_STEP = 0.05
export const SPEED_PRESETS: readonly number[] = [0.8, 1, 1.2, 1.5, 2, 2.5]
export const WORDS_PER_MINUTE = 150 // at 1x

export const AUTO_SPEED_WORDS = 650
export const AUTO_SPEED_INCREMENT = 0.05
export const AUTO_SPEED_CAP = 2.5

const hundredths = (n: number): number => Math.round(n * 100)
const safeSpeed = (speed: number): number => (Number.isFinite(speed) ? speed : 1)

/**
 * Counts whitespace-separated tokens that contain at least one letter or digit,
 * so a lone "—" or "-" is not a word. "don't stop." is 2; hyphenated compounds
 * ("well-known") are one.
 */
export function countWords(text: string): number {
  let n = 0
  for (const token of text.split(/\s+/)) {
    if (/[\p{L}\p{N}]/u.test(token)) n++
  }
  return n
}

/** Words in items[fromIndex..]; 0 past the end. A negative or NaN index counts from the start. */
export function wordsRemaining(items: { text: string }[], fromIndex: number): number {
  const start = Number.isFinite(fromIndex) ? Math.max(0, Math.floor(fromIndex)) : 0
  let total = 0
  for (let i = start; i < items.length; i++) total += countWords(items[i].text)
  return total
}

/**
 * The first word-like segment of `text` (Intl word segmentation), skipping a leading list ordinal such as "1. " or "a) ".
 * Longer than `max` characters it is cut to max-1 characters plus "…". '' when there is no word.
 */
export function firstWord(text: string, max = 20): string {
  const body = text.trimStart().replace(/^\(?(?:\d{1,3}|[A-Za-z]|[ivxIVX]{1,4})[.)]\s/, '')
  const seg = new Intl.Segmenter(undefined, { granularity: 'word' })
  let word = ''
  for (const s of seg.segment(body)) {
    if (s.isWordLike) {
      word = s.segment
      break
    }
  }
  return cut(word, max)
}

/** A spoken word as a label: without the punctuation that follows it (word-timing.ts folds it into the word). */
export function wordLabel(spoken: string, max = 20): string {
  return cut(spoken.replace(/[\p{P}\s]+$/u, ''), max)
}

function cut(word: string, max: number): string {
  const chars = [...word]
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : word
}

/** Seconds to read `words` at `speed`. Speed is clamped to [SPEED_MIN, SPEED_MAX]; bad word counts give 0. */
export function estimateSeconds(words: number, speed: number): number {
  if (!Number.isFinite(words) || words <= 0) return 0
  const s = Math.min(SPEED_MAX, Math.max(SPEED_MIN, safeSpeed(speed)))
  return (words / (WORDS_PER_MINUTE * s)) * 60
}

/** "45s", "12 min", "1 h 05 min". Non-finite or negative input gives "0s". */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0s'
  const s = Math.round(seconds)
  if (s < 60) return `${s}s`
  const totalMin = Math.round(s / 60) // >= 1 once s >= 60
  if (totalMin < 60) return `${totalMin} min`
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  return `${h} h ${String(m).padStart(2, '0')} min`
}

/** One 0.05 step up or down, exact to 2 decimals, clamped to [SPEED_MIN, SPEED_MAX]. */
export function stepSpeed(speed: number, dir: 1 | -1): number {
  const next = hundredths(safeSpeed(speed)) + dir * hundredths(SPEED_STEP)
  return Math.min(hundredths(SPEED_MAX), Math.max(hundredths(SPEED_MIN), next)) / 100
}

export function speedLabel(speed: number): 'Slow' | 'Normal' | 'Fast' | 'Very fast' {
  const s = safeSpeed(speed)
  if (s < 0.95) return 'Slow'
  if (s < 1.3) return 'Normal'
  if (s < 2) return 'Fast'
  return 'Very fast'
}

/**
 * Adds AUTO_SPEED_INCREMENT for every AUTO_SPEED_WORDS boundary in
 * (prevWords, nowWords], never exceeding AUTO_SPEED_CAP. A speed already at or
 * above the cap is returned unchanged, as is any non-forward movement.
 */
export function autoSpeedAfter(prevWords: number, nowWords: number, speed: number): number {
  const current = safeSpeed(speed)
  if (!Number.isFinite(nowWords) || nowWords <= prevWords) return current
  const prev = Number.isFinite(prevWords) ? Math.max(0, prevWords) : 0
  const crossed = Math.floor(nowWords / AUTO_SPEED_WORDS) - Math.floor(prev / AUTO_SPEED_WORDS)
  if (crossed <= 0) return current
  const cap = hundredths(AUTO_SPEED_CAP)
  const now = hundredths(current)
  if (now >= cap) return current
  return Math.min(cap, now + crossed * hundredths(AUTO_SPEED_INCREMENT)) / 100
}

// Auto speed-up for one read: counts the words read and asks for AUTO_SPEED_INCREMENT more speed at every
// AUTO_SPEED_WORDS boundary (autoSpeedAfter in math.ts; capped at AUTO_SPEED_CAP). Pure: the caller saves the speed
// it returns (the reader shell does so through the saved settings, never with cmd/set-speed).
//
// Words are counted with a HIGH-WATER MARK: a sentence counts only when its index is above every index counted so
// far in this read. Going back (Previous, click-to-jump backwards) and reading forward again therefore never counts
// the same sentences twice, so a boundary can never fire twice; the same sentence reported again (a resume) is
// ignored too. A forward jump counts the sentence it lands on, not the skipped ones.
import { autoSpeedAfter } from './math'

export interface AutoSpeed {
  /**
   * Sentence `index` (of `words` words) started at `speed`. Returns the new speed when a boundary was crossed and
   * the speed changes, otherwise null (so the caller saves at most once per crossing, and never without a change).
   */
  onSentence(index: number, words: number, speed: number): number | null
  /** Starts a new count: a new read, or auto speed switched off/on. */
  reset(): void
}

export function createAutoSpeed(): AutoSpeed {
  let highest = -1
  let total = 0
  return {
    onSentence(index, words, speed) {
      if (!Number.isInteger(index) || index <= highest) return null
      highest = index
      if (!Number.isFinite(words) || words <= 0) return null
      const prev = total
      total += words
      const next = autoSpeedAfter(prev, total, speed)
      return next === speed ? null : next
    },
    reset() {
      highest = -1
      total = 0
    },
  }
}

// Auto speed-up for one read: counts the words read and asks for AUTO_SPEED_INCREMENT more speed at every
// AUTO_SPEED_WORDS boundary (autoSpeedAfter in math.ts; capped at AUTO_SPEED_CAP). Pure: the caller saves the speed
// it returns (the reader shell does so through the saved settings, never with cmd/set-speed).
//
// Every sentence HEARD in this read counts exactly once, whatever the order: a set of counted indexes. Going back
// (Previous, click-to-jump backwards) and reading forward again never counts a sentence twice, so the total only
// grows by new words and a boundary can never fire twice; sentences jumped over are not counted until they are
// heard; after a jump forward then back, the sentences heard for the first time on the way are counted.
import { autoSpeedAfter } from '../shared/reading-math'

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
  let counted = new Set<number>()
  let total = 0
  return {
    onSentence(index, words, speed) {
      if (!Number.isInteger(index) || index < 0 || counted.has(index)) return null
      counted.add(index)
      if (!Number.isFinite(words) || words <= 0) return null
      const prev = total
      total += words
      const next = autoSpeedAfter(prev, total, speed)
      return next === speed ? null : next
    },
    reset() {
      counted = new Set()
      total = 0
    },
  }
}

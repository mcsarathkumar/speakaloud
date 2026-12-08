// The estimated current word: spoken words weighted by length and pauses, mapped onto the audio clock.
import { describe, expect, it } from 'vitest'
import { audioTime, spokenWords, wordIndexAt, type Timing } from '../../../src/highlight/word-timing'

const timing = (t: Partial<Timing> = {}): Timing => ({ index: 0, duration: 2, position: 0, rate: 1, at: 0, playing: true, ...t })
/** A paused timing at `position` (no clock running). */
const at = (position: number, t: Partial<Timing> = {}): Timing => timing({ position, playing: false, ...t })

describe('spokenWords', () => {
  it('weighs letters and folds the following punctuation into the word', () => {
    const w = spokenWords('Hello, world.')
    expect(w.map((x) => x.weight)).toEqual([9, 13])
    expect(w.map((x) => [x.start, x.end])).toEqual([[0, 6], [7, 13]])
  })

  it('weighs digits 3 each (no weight for separators) and adds 6 for a currency prefix, which starts the word', () => {
    const w = spokenWords('Rs.500,000 paid')
    expect(w[0]!.weight).toBe(6 + 18)
    expect(w[0]!.start).toBe(0)
    expect(w).toHaveLength(2)
    expect(spokenWords('$5.50 now')[0]).toEqual({ start: 0, end: 5, weight: 6 + 9 })
    expect(spokenWords('cost ₹20;')[1]).toEqual({ start: 5, end: 9, weight: 6 + 6 + 4 })
  })

  it('adds 8 for . ? ! – — and gives every word at least 2', () => {
    expect(spokenWords('a b? c — d').map((x) => x.weight)).toEqual([2, 9, 9, 2])
  })

  it('has no words in an empty or punctuation-only text', () => {
    expect(spokenWords('')).toEqual([])
    expect(spokenWords(' … ')).toEqual([])
  })
})

describe('audioTime', () => {
  it('runs the clock at the playback rate while playing, and stands still when paused', () => {
    expect(audioTime(timing({ position: 0.5, rate: 1.5, at: 1000, duration: 5 }), 2000)).toBeCloseTo(2)
    expect(audioTime(at(0.5, { at: 1000 }), 2000)).toBe(0.5)
  })

  it('is clamped to [0, duration]', () => {
    expect(audioTime(timing({ position: 1.5, at: 0, duration: 2 }), 5000)).toBe(2)
    expect(audioTime(timing({ position: 0, at: 1000 }), 0)).toBe(0)
  })
})

describe('wordIndexAt', () => {
  const words = spokenWords('One two three four five six seven.')

  it('is the first word at 0, the last just before the end, and never goes back', () => {
    expect(wordIndexAt(words, at(0), 0)).toBe(0)
    expect(wordIndexAt(words, at(0.999 * 2), 0)).toBe(words.length - 1)
    let last = 0
    for (let k = 0; k <= 100; k++) {
      const i = wordIndexAt(words, at((2 * k) / 100), 0)!
      expect(i).toBeGreaterThanOrEqual(last)
      last = i
    }
    expect(last).toBe(words.length - 1)
  })

  it('spreads the words over the speech, not the silence around it', () => {
    const t = { speechStart: 0.12, speechEnd: 1.8, duration: 2.4 }
    expect(wordIndexAt(words, at(0.1, t), 0)).toBe(0)
    expect(wordIndexAt(words, at(2.0, t), 0)).toBe(words.length - 1)
  })

  it('is null without a usable duration or without words', () => {
    expect(wordIndexAt(words, at(0.5, { duration: null }), 0)).toBeNull()
    expect(wordIndexAt(words, at(0.5, { duration: Number.POSITIVE_INFINITY }), 0)).toBeNull()
    expect(wordIndexAt(words, at(0, { duration: 0 }), 0)).toBeNull()
    expect(wordIndexAt([], at(0.5), 0)).toBeNull()
  })

  it('keeps the word across a rate change (the new timing carries the position at that moment)', () => {
    const before = timing({ position: 0, rate: 1, at: 0, duration: 4 })
    const pos = audioTime(before, 1500)
    const after = timing({ position: pos, rate: 2, at: 1500, duration: 4 })
    expect(audioTime(after, 1500)).toBe(audioTime(before, 1500))
    expect(wordIndexAt(words, after, 1500)).toBe(wordIndexAt(words, before, 1500))
    expect(wordIndexAt(words, after, 1501)).toBe(wordIndexAt(words, before, 1501))
  })
})

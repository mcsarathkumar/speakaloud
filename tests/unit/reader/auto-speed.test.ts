// Auto speed: per-read word counter with a high-water mark, one 0.05 step per 650-word boundary, capped at 2.5.
import { describe, expect, it } from 'vitest'
import { createAutoSpeed } from '../../../src/reader/auto-speed'

/** Feeds sentences 0..n-1 of `words` words each in order, applying every returned speed; returns the updates. */
function readInOrder(n: number, words: number, start = 1, a = createAutoSpeed()): { speed: number; updates: [number, number][] } {
  let speed = start
  const updates: [number, number][] = []
  for (let i = 0; i < n; i++) {
    const next = a.onSentence(i, words, speed)
    if (next !== null) {
      updates.push([i, next])
      speed = next
    }
  }
  return { speed, updates }
}

describe('createAutoSpeed', () => {
  it('with 300-word sentences, steps by exactly 0.05 at the third sentence (900 > 650) and again at 1,300', () => {
    const a = createAutoSpeed()
    expect(a.onSentence(0, 300, 1)).toBeNull() // 300
    expect(a.onSentence(1, 300, 1)).toBeNull() // 600
    expect(a.onSentence(2, 300, 1)).toBe(1.05) // 900: crosses 650 once
    expect(a.onSentence(3, 300, 1.05)).toBeNull() // 1,200
    expect(a.onSentence(4, 300, 1.05)).toBe(1.1) // 1,500: crosses 1,300
    expect(a.onSentence(5, 300, 1.1)).toBeNull() // 1,800
  })

  it('gives exactly one update per boundary crossed', () => {
    expect(readInOrder(10, 300).updates).toEqual([[2, 1.05], [4, 1.1], [6, 1.15], [8, 1.2]]) // 3,000 words: 4 boundaries
  })

  it('a sentence crossing two boundaries at once steps twice in one update', () => {
    const a = createAutoSpeed()
    expect(a.onSentence(0, 1400, 1)).toBe(1.1)
  })

  it('never raises the speed above the cap, and never lowers a speed already above it', () => {
    expect(readInOrder(10, 300, 2.45).updates).toEqual([[2, 2.5]])
    expect(readInOrder(10, 300, 2.8).updates).toEqual([])
    expect(readInOrder(10, 300, 2.5).updates).toEqual([])
  })

  it('a backward jump does not count the sentences it reads again', () => {
    const a = createAutoSpeed()
    expect(a.onSentence(0, 300, 1)).toBeNull()
    expect(a.onSentence(1, 300, 1)).toBeNull() // 600
    // Back to 0 and forward again: 0 and 1 are already counted.
    expect(a.onSentence(0, 300, 1)).toBeNull()
    expect(a.onSentence(1, 300, 1)).toBeNull()
    expect(a.onSentence(2, 300, 1)).toBe(1.05) // 900, not 1,500 (which would also be one step) ...
    expect(a.onSentence(0, 300, 1.05)).toBeNull()
    expect(a.onSentence(1, 300, 1.05)).toBeNull()
    expect(a.onSentence(2, 300, 1.05)).toBeNull()
    expect(a.onSentence(3, 300, 1.05)).toBeNull() // ... 1,200: had 0-2 been counted twice this would be 2,100 (3 steps)
    expect(a.onSentence(4, 300, 1.05)).toBe(1.1) // 1,500
  })

  it('counts every heard sentence once whatever the order: 5 -> 30, then back to 10..29 are counted', () => {
    const a = createAutoSpeed()
    let speed = 1
    const updates: number[] = []
    const hear = (i: number) => {
      const next = a.onSentence(i, 100, speed)
      if (next !== null) { updates.push(next); speed = next }
    }
    for (let i = 0; i <= 5; i++) hear(i) // 600
    hear(30) // 700: first boundary
    for (let i = 10; i <= 29; i++) hear(i) // 20 more sentences heard for the first time: 2,700
    for (let i = 10; i <= 29; i++) hear(i) // heard again: not counted
    expect(updates).toEqual([1.05, 1.1, 1.15, 1.2]) // 650, 1,300, 1,950, 2,600: one update per crossing
  })

  it('skipped sentences (jumped over, never heard) are not counted', () => {
    const a = createAutoSpeed()
    expect(a.onSentence(0, 300, 1)).toBeNull()
    expect(a.onSentence(20, 300, 1)).toBeNull() // 600, not 21 sentences' worth
    expect(a.onSentence(3, 300, 1)).toBe(1.05) // 900: an earlier, unheard sentence counts when heard
  })

  it('the same sentence reported twice (a repeat, a resume) is counted once', () => {
    const a = createAutoSpeed()
    for (let k = 0; k < 5; k++) expect(a.onSentence(0, 600, 1)).toBeNull()
    expect(a.onSentence(1, 100, 1)).toBe(1.05)
  })

  it('reset starts a new count (a new read)', () => {
    const a = createAutoSpeed()
    a.onSentence(0, 300, 1)
    a.onSentence(1, 300, 1) // 600
    a.reset()
    expect(a.onSentence(0, 300, 1)).toBeNull() // 300 of the new read, not 900
    expect(a.onSentence(1, 300, 1)).toBeNull()
    expect(a.onSentence(2, 300, 1)).toBe(1.05)
  })

  it('a read that starts mid-document counts from its first sentence', () => {
    const a = createAutoSpeed()
    expect(a.onSentence(40, 300, 1)).toBeNull()
    expect(a.onSentence(41, 300, 1)).toBeNull()
    expect(a.onSentence(42, 300, 1)).toBe(1.05)
  })

  it('ignores bad input', () => {
    const a = createAutoSpeed()
    expect(a.onSentence(Number.NaN, 300, 1)).toBeNull()
    expect(a.onSentence(0, Number.NaN, 1)).toBeNull()
    expect(a.onSentence(1, -5, 1)).toBeNull()
    expect(a.onSentence(2, 700, Number.NaN)).toBe(1.05) // a non-finite speed counts as 1x
  })
})

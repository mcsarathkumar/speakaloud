// Reverse map from text-layer items to sentences, the plain-click test and the "play from here" start index.
import { describe, expect, it } from 'vitest'
import { buildSentenceIndex, sentenceAt } from '../../../../src/formats/pdf/sentence-map'
import { firstSentenceOnPage, isPlainClick } from '../../../../src/highlight/sentence-rules'

describe('buildSentenceIndex / sentenceAt', () => {
  const spans = [
    { page: 1, itemIndexes: [0, 1] }, // sentence 0
    { page: 1, itemIndexes: [2] }, // sentence 1 ends inside item 2 ...
    { page: 1, itemIndexes: [2, 3] }, // ... and sentence 2 starts there: item 2 is shared
    { page: 2, itemIndexes: [0] }, // sentence 3 (page 2, item 0: same item index as sentence 0, other page)
  ]
  const index = buildSentenceIndex(spans)

  it('maps every item of every sentence to that sentence', () => {
    expect(sentenceAt(index, 1, 0)).toBe(0)
    expect(sentenceAt(index, 1, 1)).toBe(0)
    expect(sentenceAt(index, 1, 3)).toBe(2)
    expect(sentenceAt(index, 2, 0)).toBe(3)
  })

  it('gives a shared item to the earliest sentence, whatever the order of the spans', () => {
    expect(sentenceAt(index, 1, 2)).toBe(1)
    const reversed = buildSentenceIndex([
      { page: 1, itemIndexes: [5] },
      { page: 1, itemIndexes: [5, 6] },
      { page: 1, itemIndexes: [5] },
    ])
    expect(sentenceAt(reversed, 1, 5)).toBe(0)
    expect(sentenceAt(reversed, 1, 6)).toBe(1)
  })

  it('returns undefined for unmapped items and pages', () => {
    expect(sentenceAt(index, 1, 4)).toBeUndefined()
    expect(sentenceAt(index, 2, 1)).toBeUndefined()
    expect(sentenceAt(index, 3, 0)).toBeUndefined()
    expect(sentenceAt(buildSentenceIndex([]), 1, 0)).toBeUndefined()
  })

  it('with a character offset, picks the sentence whose part of the item holds it (two sentences on one line)', () => {
    // Item 2 is "The end. Next one" (raw): sentence 1 is [0, 8), sentence 2 is [9, 17).
    const withParts = buildSentenceIndex([
      { page: 1, itemIndexes: [0], parts: [{ itemIndex: 0, from: 0, to: 5 }] },
      { page: 1, itemIndexes: [2], parts: [{ itemIndex: 2, from: 0, to: 8 }] },
      { page: 1, itemIndexes: [2, 3], parts: [{ itemIndex: 2, from: 9, to: 17 }, { itemIndex: 3, from: 0, to: 4 }] },
    ])
    expect(sentenceAt(withParts, 1, 2, 0)).toBe(1)
    expect(sentenceAt(withParts, 1, 2, 7)).toBe(1)
    expect(sentenceAt(withParts, 1, 2, 8)).toBe(1) // the caret just after the full stop (right half of ".")
    expect(sentenceAt(withParts, 1, 2, 9)).toBe(2) // the caret before "N" (right half of the space)
    expect(sentenceAt(withParts, 1, 2, 16)).toBe(2)
    expect(sentenceAt(withParts, 1, 2, 40)).toBe(2) // past the text: the nearest part
    expect(sentenceAt(withParts, 1, 2)).toBe(1) // no caret: the earliest sentence
    expect(sentenceAt(withParts, 1, 3, 2)).toBe(2)
    expect(sentenceAt(withParts, 1, 0, 3)).toBe(0)
  })

  it('a whole-item entry (no parts) holds every offset', () => {
    const mixed = buildSentenceIndex([{ page: 1, itemIndexes: [0] }, { page: 1, itemIndexes: [0], parts: [{ itemIndex: 0, from: 4, to: 9 }] }])
    expect(sentenceAt(mixed, 1, 0, 6)).toBe(0)
  })

  it('builds the index of 5,000 sentences well under 100 ms', () => {
    const big = Array.from({ length: 5000 }, (_, i) => ({
      page: 1 + Math.floor(i / 50),
      itemIndexes: [((i % 50) * 3), ((i % 50) * 3) + 1, ((i % 50) * 3) + 2],
    }))
    const t0 = performance.now()
    const m = buildSentenceIndex(big)
    const ms = performance.now() - t0
    expect(ms).toBeLessThan(100)
    expect(sentenceAt(m, 100, 149)).toBe(4999)
    expect(m.size).toBe(15000)
  })
})

describe('isPlainClick', () => {
  const plain = { button: 0, detail: 1, defaultPrevented: false, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }
  const collapsed = { isCollapsed: true }

  it('accepts a plain left click with a collapsed or missing selection', () => {
    expect(isPlainClick(plain, collapsed)).toBe(true)
    expect(isPlainClick(plain, null)).toBe(true)
  })

  it.each([
    ['right button', { button: 2 }],
    ['middle button', { button: 1 }],
    ['double click', { detail: 2 }],
    ['triple click', { detail: 3 }],
    ['keyboard-generated click (detail 0)', { detail: 0 }],
    ['shift', { shiftKey: true }],
    ['ctrl', { ctrlKey: true }],
    ['meta', { metaKey: true }],
    ['alt', { altKey: true }],
    ['default prevented', { defaultPrevented: true }],
  ])('rejects %s', (_name, patch) => {
    expect(isPlainClick({ ...plain, ...patch }, collapsed)).toBe(false)
  })

  it('rejects a click that ends a text selection', () => {
    expect(isPlainClick(plain, { isCollapsed: false })).toBe(false)
  })
})

describe('firstSentenceOnPage', () => {
  const spans = [
    { page: 1, itemIndexes: [0] },
    { page: 1, itemIndexes: [1] },
    { page: 3, itemIndexes: [0] },
    { page: 4, itemIndexes: [0] },
  ]

  it('picks the first sentence on the page', () => {
    expect(firstSentenceOnPage(spans, 1)).toBe(0)
    expect(firstSentenceOnPage(spans, 3)).toBe(2)
    expect(firstSentenceOnPage(spans, 4)).toBe(3)
  })

  it('on a page without text, picks the first sentence after it', () => {
    expect(firstSentenceOnPage(spans, 2)).toBe(2)
  })

  it('falls back to 0 past the last sentence, for no sentences, or a bad page', () => {
    expect(firstSentenceOnPage(spans, 9)).toBe(0)
    expect(firstSentenceOnPage([], 1)).toBe(0)
    expect(firstSentenceOnPage(spans, Number.NaN)).toBe(0)
  })
})

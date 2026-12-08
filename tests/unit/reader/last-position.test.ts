import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadPosition, positionOf, savePosition, sentenceFor } from '../../../src/reader/last-position'

// Sentences 0-2 are on page 1, sentences 3-5 on page 3.
const spans = [1, 1, 1, 3, 3, 3].map((page) => ({ page, itemIndexes: [0] }))

describe('positionOf and sentenceFor', () => {
  it('a position is the page and the sentence counted on that page', () => {
    expect(positionOf(spans, 1)).toEqual({ page: 1, sentence: 1 })
    expect(positionOf(spans, 5)).toEqual({ page: 3, sentence: 2 })
    expect(positionOf(spans, 99)).toBeNull()
  })

  it('goes back to that sentence', () => {
    expect(sentenceFor(spans, { page: 1, sentence: 0 })).toBe(0)
    expect(sentenceFor(spans, { page: 3, sentence: 1 })).toBe(4)
  })

  it('a sentence that is no longer there gives the start of its page; a page without text gives nothing', () => {
    expect(sentenceFor(spans, { page: 1, sentence: 9 })).toBe(0)
    expect(sentenceFor(spans, { page: 2, sentence: 0 })).toBeNull()
  })
})

describe('storage', () => {
  let store: Record<string, unknown>
  let set: ReturnType<typeof vi.fn>
  beforeEach(() => {
    store = {}
    set = vi.fn(async (v: Record<string, unknown>) => void Object.assign(store, v))
    vi.stubGlobal('chrome', { storage: { local: { get: async (k: string) => ({ [k]: store[k] }), set } } })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('keeps one place per document', async () => {
    await savePosition('abc', { page: 3, sentence: 1 })
    expect(store).toEqual({ 'pdfpos:abc': { page: 3, sentence: 1 } })
    expect(await loadPosition('abc')).toEqual({ page: 3, sentence: 1 })
    expect(await loadPosition('other')).toBeNull()
  })

  it('ignores a stored value that is not a place, and a storage that fails', async () => {
    store['pdfpos:abc'] = { page: 'x' }
    expect(await loadPosition('abc')).toBeNull()
    set.mockRejectedValueOnce(new Error('quota'))
    await expect(savePosition('abc', { page: 1, sentence: 0 })).resolves.toBeUndefined()
  })
})

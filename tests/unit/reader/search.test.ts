import { describe, expect, it } from 'vitest'
import { findMatches, MAX_MATCHES, nearestMatch } from '../../../src/reader/search'
import { groupIntoParagraphs, type PdfParagraph } from '../../../src/formats/pdf/pdf-text'
import { sentenceParts } from '../../../src/formats/pdf/text-offsets'

const para = (page: number, text: string): PdfParagraph => ({ page, text, itemIndexes: [] })

describe('findMatches', () => {
  it('finds a phrase that wraps onto the next line of a paragraph', () => {
    // pdf-text.ts joins lines with one space
    const paras = [para(1, 'The quick brown fox jumps over the lazy dog.')]
    expect(findMatches(paras, 'brown fox')).toEqual([{ page: 1, para: 0, start: 10, end: 19 }])
    expect(findMatches(paras, 'brown   fox')).toHaveLength(1) // spaces in the query count as one
  })

  it('ignores case, in document order across pages', () => {
    const paras = [para(1, 'Alpha beta ALPHA'), para(2, 'alpha')]
    expect(findMatches(paras, 'AlPhA').map((m) => [m.page, m.start])).toEqual([[1, 0], [1, 11], [2, 0]])
  })

  it('does not count a match inside the previous one', () => {
    expect(findMatches([para(1, 'aaaa')], 'aa').map((m) => m.start)).toEqual([0, 2])
  })

  it('is empty for a blank query and for no match', () => {
    expect(findMatches([para(1, 'text')], '')).toEqual([])
    expect(findMatches([para(1, 'text')], '   ')).toEqual([])
    expect(findMatches([para(1, 'text')], 'zzz')).toEqual([])
  })

  it('stops at the cap', () => {
    expect(findMatches([para(1, 'a'.repeat(MAX_MATCHES + 500))], 'a')).toHaveLength(MAX_MATCHES)
  })

  it('keeps offsets right when lower-casing would change a letter\'s length', () => {
    const [m] = findMatches([para(1, 'İ x İ y')], 'y')
    expect(m!.start).toBe(6)
  })
})

describe('a phrase across a word hyphenated at a line end', () => {
  const item = (str: string, y: number) => ({ str, transform: [12, 0, 0, 12, 72, y], width: str.length * 6, height: 12 })

  it('matches the joined word and maps back to the raw text of both lines', () => {
    const paras = groupIntoParagraphs(1, [item('This is an exam-', 700), item('ple of it.', 686)])
    expect(paras[0]!.text).toBe('This is an example of it.')
    const [m] = findMatches(paras, 'Example of')
    expect([m!.start, m!.end]).toEqual([11, 21])
    // The first line's part runs to its end, the dropped hyphen included; the second starts at its first letter.
    expect(sentenceParts(paras[0]!.ranges!, m!.start, m!.end)).toEqual([
      { itemIndex: 0, from: 11, to: 16 },
      { itemIndex: 1, from: 0, to: 6 },
    ])
  })
})

describe('nearestMatch', () => {
  const m = (page: number) => ({ page, para: 0, start: 0, end: 1 })
  it('is the first match on or after the page, else the first', () => {
    expect(nearestMatch([m(1), m(3), m(5)], 3)).toBe(1)
    expect(nearestMatch([m(1), m(3), m(5)], 4)).toBe(2)
    expect(nearestMatch([m(1), m(3)], 9)).toBe(0)
    expect(nearestMatch([], 2)).toBe(0)
  })
})

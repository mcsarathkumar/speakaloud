// Character offsets of a sentence inside each text-layer item: normalised paragraph offsets back to the raw `item.str`
// (the text node of the item's span), so the bands start and end exactly at the sentence, mid-line.
import { describe, expect, it } from 'vitest'
import { rawEnd, rawOffset, sentenceParts } from '../../../../src/formats/pdf/text-offsets'
import { groupIntoParagraphs, type PdfTextItem } from '../../../../src/formats/pdf/pdf-text'
import { buildPdfItems } from '../../../../src/formats/pdf/pdf-items'

const item = (str: string, x: number, y: number, width = str.length * 6): PdfTextItem => ({ str, transform: [12, 0, 0, 12, x, y], width, height: 12 })
/** The raw text of each part, as the band would cover it in the span's text node. */
const texts = (strs: string[], parts: { itemIndex: number; from: number; to: number }[]) => parts.map((p) => strs[p.itemIndex]!.slice(p.from, p.to))

describe('rawOffset / rawEnd', () => {
  it('maps offsets 1:1 when the raw text is already normalised', () => {
    expect(rawOffset('Hello world', 0)).toBe(0)
    expect(rawOffset('Hello world', 6)).toBe(6)
    expect(rawEnd('Hello world', 5)).toBe(5)
    expect(rawEnd('Hello world', 11)).toBe(11)
  })

  it('skips leading spaces (the normalised text is trimmed)', () => {
    expect(rawOffset('   Hi there', 0)).toBe(3)
    expect(rawOffset('   Hi there', 3)).toBe(6)
    expect(rawEnd('   Hi there', 2)).toBe(5)
  })

  it('stops before trailing spaces', () => {
    expect(rawEnd('Hi there   ', 8)).toBe(8)
    expect(rawOffset('Hi there   ', 8)).toBe(8)
    expect(rawEnd('Hi there   ', 99)).toBe(8) // past the end: clamped to the last non-space character
  })

  it('counts a run of spaces (or tabs, newlines) as one character', () => {
    const raw = 'One.   Two\t\tthree'
    // normalised: 'One. Two three'
    expect(rawOffset(raw, 5)).toBe(7) // 'T'
    expect(raw.slice(rawOffset(raw, 5), rawEnd(raw, 8))).toBe('Two')
    expect(raw.slice(rawOffset(raw, 9), rawEnd(raw, 14))).toBe('three')
    expect(rawOffset(raw, 4)).toBe(4) // the collapsed space maps to the start of its run
  })

  it('handles a whitespace-only or empty string', () => {
    expect(rawOffset('   ', 0)).toBe(3)
    expect(rawEnd('   ', 0)).toBe(3)
    expect(rawOffset('', 0)).toBe(0)
    expect(rawEnd('', 3)).toBe(0)
  })
})

describe('sentenceParts', () => {
  it('covers the part of each overlapping item, in raw offsets', () => {
    // Paragraph text 'One. Two three. Fo': item 0 is 'One. Two' (0-8, raw with spaces around), item 1 'three. Fo' (9-18).
    const ranges = [
      { itemIndex: 0, start: 0, end: 8, raw: '  One. Two  ' },
      { itemIndex: 1, start: 9, end: 18, raw: 'three. Fo' },
    ]
    // The sentence 'Two three.' is 5-15.
    expect(sentenceParts(ranges, 5, 15)).toEqual([
      { itemIndex: 0, from: 7, to: 10 },
      { itemIndex: 1, from: 0, to: 6 },
    ])
  })

  it('includes a hyphen dropped at a line break when the sentence runs past it', () => {
    // 'exam-' + 'ple' -> 'example': the range of 'exam-' ends before its hyphen.
    const ranges = [
      { itemIndex: 0, start: 0, end: 13, raw: 'This is exam-' },
      { itemIndex: 1, start: 13, end: 18, raw: 'ple. ' },
    ]
    expect(sentenceParts(ranges, 0, 17)).toEqual([
      { itemIndex: 0, from: 0, to: 13 }, // 'This is exam-' with its hyphen
      { itemIndex: 1, from: 0, to: 4 }, // 'ple.'
    ])
  })

  it('falls back to normalised offsets when the raw text is unknown', () => {
    expect(sentenceParts([{ itemIndex: 3, start: 10, end: 20 }], 12, 30)).toEqual([{ itemIndex: 3, from: 2, to: 10 }])
  })

  it('returns nothing for a sentence outside every range', () => {
    expect(sentenceParts([{ itemIndex: 0, start: 0, end: 5, raw: 'Hello' }], 6, 9)).toEqual([])
  })
})

describe('buildPdfItems: character parts per sentence', () => {
  it('a sentence spanning 3 items (with spaces, a dehyphenated break and a shared line)', () => {
    const strs = ['  Reading a PDF is an exam-', 'ple of   it. Then a', 'second one ends here.  ']
    const items = [item(strs[0]!, 72, 720), item(strs[1]!, 72, 706), item(strs[2]!, 72, 692)]
    const { items: sentences, spans } = buildPdfItems(groupIntoParagraphs(1, items))
    expect(sentences.map((s) => s.text)).toEqual(['Reading a PDF is an example of it.', 'Then a second one ends here.'])
    expect(texts(strs, spans[0]!.parts!)).toEqual(['Reading a PDF is an exam-', 'ple of   it.'])
    expect(texts(strs, spans[1]!.parts!)).toEqual(['Then a', 'second one ends here.'])
    expect(spans[0]!.itemIndexes).toEqual([0, 1])
    expect(spans[1]!.itemIndexes).toEqual([1, 2])
  })

  it('two sentences in one item: each gets its own slice of the item', () => {
    const strs = ['First one. Second one.']
    const { spans } = buildPdfItems(groupIntoParagraphs(1, [item(strs[0]!, 72, 720)]))
    expect(texts(strs, spans[0]!.parts!)).toEqual(['First one.'])
    expect(texts(strs, spans[1]!.parts!)).toEqual(['Second one.'])
    expect(spans[1]!.parts![0]!.from).toBe(11)
  })

  it('separate items on one line joined with a space, and blank items ignored', () => {
    const strs = ['Alpha beta.', ' ', 'Gamma delta.', '']
    const items = [item(strs[0]!, 72, 720, 66), item(strs[1]!, 138, 720, 3), item(strs[2]!, 141, 720, 72), item(strs[3]!, 220, 720, 0)]
    const { spans } = buildPdfItems(groupIntoParagraphs(1, items))
    expect(spans.map((s) => s.itemIndexes)).toEqual([[0], [2]])
    expect(texts(strs, spans[0]!.parts!)).toEqual(['Alpha beta.'])
    expect(texts(strs, spans[1]!.parts!)).toEqual(['Gamma delta.'])
  })
})

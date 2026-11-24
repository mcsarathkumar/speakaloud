import { describe, expect, it } from 'vitest'
import { buildPdfItems, groupIntoParagraphs, type PdfParagraph, type PdfTextItem } from '../../src/pdf/pdf-text'

/** A text item at (x, y) (PDF user space: y grows upwards), font size `h`, ~0.5 em per character. */
const item = (str: string, x: number, y: number, h = 12, width = str.length * h * 0.5): PdfTextItem => ({
  str,
  transform: [h, 0, 0, h, x, y],
  width,
  height: h,
})

describe('groupIntoParagraphs', () => {
  it('joins lines closer than 1.5x the median line gap and breaks on a larger gap', () => {
    const items = [
      item('First line of the first paragraph', 72, 700),
      item('and its second line.', 72, 686),
      item('Another paragraph starts here', 72, 650), // gap 36 > 1.5 x 14
      item('and goes on.', 72, 636),
    ]
    const paras = groupIntoParagraphs(1, items)
    expect(paras.map((p) => p.text)).toEqual([
      'First line of the first paragraph and its second line.',
      'Another paragraph starts here and goes on.',
    ])
    expect(paras.map((p) => p.itemIndexes)).toEqual([[0, 1], [2, 3]])
    expect(paras.every((p) => p.page === 1)).toBe(true)
  })

  it('keeps a regular block of lines as one paragraph', () => {
    const items = [0, 1, 2, 3].map((i) => item(`Line number ${i} of the block`, 72, 700 - i * 14))
    expect(groupIntoParagraphs(1, items)).toHaveLength(1)
  })

  it('dehyphenates a word broken at a line end', () => {
    const paras = groupIntoParagraphs(1, [item('This is an exam-', 72, 700), item('ple of hyphenation.', 72, 686)])
    expect(paras).toHaveLength(1)
    expect(paras[0]!.text).toBe('This is an example of hyphenation.')
  })

  it('keeps the hyphen of a compound broken before a capital', () => {
    const paras = groupIntoParagraphs(1, [item('We met Jean-', 72, 700), item('Pierre today.', 72, 686)])
    expect(paras[0]!.text).toBe('We met Jean-Pierre today.')
  })

  it('joins items on the same line with a space only where there is a gap', () => {
    const paras = groupIntoParagraphs(1, [
      item('Hello', 72, 700, 12, 30),
      item('world', 106, 700, 12, 30), // 4 units after "Hello"
      item('s', 136, 700, 12, 6), // touching: same word
      item('.', 142, 700, 12, 3),
    ])
    expect(paras[0]!.text).toBe('Hello worlds.')
  })

  it('reads a two-column page left column first, then the right column', () => {
    const items = [
      // Row by row, as a PDF often stores them: left and right column interleaved.
      item('Left column starts here.', 50, 700, 12, 200),
      item('Right column starts here.', 320, 700, 12, 200),
      item('Left column goes on.', 50, 686, 12, 200),
      item('Right column goes on.', 320, 686, 12, 200),
      item('Left column ends.', 50, 672, 12, 200),
      item('Right column ends.', 320, 672, 12, 200),
    ]
    const text = groupIntoParagraphs(1, items).map((p) => p.text).join(' | ')
    expect(text).toBe(
      'Left column starts here. Left column goes on. Left column ends. | ' +
        'Right column starts here. Right column goes on. Right column ends.',
    )
  })

  it('reads a full-width title before the columns under it', () => {
    const items = [
      item('Left column text.', 50, 660, 12, 200),
      item('Right column text.', 320, 660, 12, 200),
      item('A Title Across Both Columns', 50, 700, 18, 470),
      item('Left again.', 50, 646, 12, 200),
      item('Right again.', 320, 646, 12, 200),
    ]
    const paras = groupIntoParagraphs(1, items).map((p) => p.text)
    expect(paras).toEqual(['A Title Across Both Columns', 'Left column text. Left again.', 'Right column text. Right again.'])
  })

  it('ignores items with an empty or blank str', () => {
    const items = [
      { str: '', transform: [12, 0, 0, 12, 72, 700], width: 0, height: 12, hasEOL: true },
      item('Only real text.', 72, 700),
      { str: '  ', transform: [12, 0, 0, 12, 200, 700], width: 6, height: 12 },
    ]
    const paras = groupIntoParagraphs(3, items)
    expect(paras).toEqual([{ page: 3, text: 'Only real text.', itemIndexes: [1], ranges: [{ itemIndex: 1, start: 0, end: 15 }] }])
  })

  it('handles a single-line page and an empty page', () => {
    expect(groupIntoParagraphs(2, [item('Just one line.', 72, 400)]).map((p) => p.text)).toEqual(['Just one line.'])
    expect(groupIntoParagraphs(2, [])).toEqual([])
  })

  it('records each item character range in the paragraph text', () => {
    const [p] = groupIntoParagraphs(1, [item('This is an exam-', 72, 700), item('ple of it.', 72, 686)])
    expect(p!.ranges).toEqual([
      { itemIndex: 0, start: 0, end: 15 }, // "This is an exam" (hyphen dropped)
      { itemIndex: 1, start: 15, end: 25 },
    ])
  })
})

describe('buildPdfItems', () => {
  const page1 = groupIntoParagraphs(1, [
    item('Reading a PDF aloud is an exam-', 72, 720),
    item('ple of what this extension does.', 72, 706),
    item('The second paragraph has two sentences. It', 72, 678),
    item('ends on this line.', 72, 664),
  ])
  const page2 = groupIntoParagraphs(2, [item('Page two has one paragraph only.', 72, 720)])

  it('numbers sentences, keeps paragraphs non-decreasing and has one span per sentence', () => {
    const { items, spans } = buildPdfItems([...page1, ...page2])
    expect(items.map((i) => i.text)).toEqual([
      'Reading a PDF aloud is an example of what this extension does.',
      'The second paragraph has two sentences.',
      'It ends on this line.',
      'Page two has one paragraph only.',
    ])
    items.forEach((it, i) => expect(it.id).toBe(i))
    expect(items.map((i) => i.paragraph)).toEqual([0, 1, 1, 2])
    expect(spans.length).toBe(items.length)
  })

  it('maps a sentence spanning two items to both item indexes, and others to only their items', () => {
    const { spans } = buildPdfItems([...page1, ...page2])
    expect(spans).toEqual([
      { page: 1, itemIndexes: [0, 1] },
      { page: 1, itemIndexes: [2] },
      { page: 1, itemIndexes: [2, 3] },
      { page: 2, itemIndexes: [0] },
    ])
  })

  it('never merges a sentence across a page boundary', () => {
    const paras = [
      ...groupIntoParagraphs(1, [item('This sentence runs off the end of the page', 72, 100)]),
      ...groupIntoParagraphs(2, [item('and finishes on the next one.', 72, 720)]),
    ]
    const { items, spans } = buildPdfItems(paras)
    expect(items.map((i) => i.text)).toEqual(['This sentence runs off the end of the page', 'and finishes on the next one.'])
    expect(spans.map((s) => s.page)).toEqual([1, 2])
  })

  it('maps to every item of the paragraph when character ranges are not known', () => {
    const paras: PdfParagraph[] = [{ page: 1, text: 'One. Two.', itemIndexes: [4, 5] }]
    expect(buildPdfItems(paras).spans).toEqual([
      { page: 1, itemIndexes: [4, 5] },
      { page: 1, itemIndexes: [4, 5] },
    ])
  })

  it('skips empty paragraphs and returns nothing for none', () => {
    expect(buildPdfItems([])).toEqual({ items: [], spans: [] })
    expect(buildPdfItems([{ page: 1, text: '   ', itemIndexes: [] }])).toEqual({ items: [], spans: [] })
  })
})

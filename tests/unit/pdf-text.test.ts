import { describe, expect, it } from 'vitest'
import { groupIntoParagraphs, markerKind, type PdfParagraph, type PdfTextItem } from '../../src/pdf/pdf-text'
import { buildPdfItems } from '../../src/pdf/pdf-items'
import { textCuts, type TextSkip } from '../../src/pdf/skip-text'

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
    expect(paras).toEqual([
      {
        page: 3,
        text: 'Only real text.',
        itemIndexes: [1],
        ranges: [{ itemIndex: 1, start: 0, end: 15, raw: 'Only real text.' }],
        box: { x0: 72, x1: 162, top: 712, bottom: 700, h: 12 },
      },
    ])
  })

  it('handles a single-line page and an empty page', () => {
    expect(groupIntoParagraphs(2, [item('Just one line.', 72, 400)]).map((p) => p.text)).toEqual(['Just one line.'])
    expect(groupIntoParagraphs(2, [])).toEqual([])
  })

  it('records each item character range in the paragraph text', () => {
    const [p] = groupIntoParagraphs(1, [item('This is an exam-', 72, 700), item('ple of it.', 72, 686)])
    expect(p!.ranges).toEqual([
      { itemIndex: 0, start: 0, end: 15, raw: 'This is an exam-' }, // "This is an exam" (hyphen dropped)
      { itemIndex: 1, start: 15, end: 25, raw: 'ple of it.' },
    ])
  })
})

describe('groupIntoParagraphs on ordinary single-column layouts', () => {
  it('keeps a superscript footnote marker inline: no marker paragraph, sentences unaffected', () => {
    const items = [
      item('The results of the trial were clear and they', 72, 714),
      item('showed a strong effect', 72, 700, 12, 130),
      item('1', 202, 704, 6.5, 3.5), // superscript: smaller and raised by 4
      item('across all groups in the trial.', 209, 700),
      item('A final line ends the paragraph.', 72, 686),
    ]
    const paras = groupIntoParagraphs(1, items)
    expect(paras.map((p) => p.text)).toEqual([
      'The results of the trial were clear and they showed a strong effect1 across all groups in the trial. ' +
        'A final line ends the paragraph.',
    ])
    expect(paras.some((p) => p.text.trim() === '1')).toBe(false)
    expect(buildPdfItems(paras).items.map((i) => i.text)).toEqual([
      'The results of the trial were clear and they showed a strong effect1 across all groups in the trial.',
      'A final line ends the paragraph.',
    ])
  })

  it('reads E = mc² in order', () => {
    const paras = groupIntoParagraphs(1, [
      item('Energy is E = mc', 72, 700, 12, 96),
      item('2', 168, 704, 7, 4),
      item('which is famous.', 176, 700),
    ])
    expect(paras.map((p) => p.text)).toEqual(['Energy is E = mc2 which is famous.'])
  })

  it('reads a centered heading before the short lines under it, as one column', () => {
    const items = [
      item('This is body text that runs across the page width here.', 72, 720, 12, 468),
      item('Shopping list', 270, 690, 14, 84),
      item('Apples', 72, 670, 12, 36),
      item('Pears', 72, 656, 12, 30),
      item('More body text runs across the full width of the page.', 72, 626, 12, 468),
      item('7', 303, 60, 10, 6), // centered page number
    ]
    expect(groupIntoParagraphs(1, items).map((p) => p.text).join(' ')).toBe(
      'This is body text that runs across the page width here. Shopping list Apples Pears ' +
        'More body text runs across the full width of the page. 7',
    )
  })

  it('does not split a paragraph at a larger word inside a line', () => {
    const paras = groupIntoParagraphs(1, [
      item('This line has one', 72, 700, 10, 90),
      item('BIG', 164, 700, 14, 25),
      item('word inside it and', 192, 700, 10, 90),
      item('continues on the next line.', 72, 688, 10, 140),
    ])
    expect(paras.map((p) => p.text)).toEqual(['This line has one BIG word inside it and continues on the next line.'])
    expect(paras[0]!.box!.h).toBe(10) // the height most characters are set in, not the largest
    expect(paras[0]!.box!.top).toBe(714) // the BIG word: 700 + 14
  })

  it('box covers the paragraph pieces: top = highest baseline + height, bottom = lowest baseline', () => {
    const [p] = groupIntoParagraphs(1, [
      item('First line of it', 80, 700, 12, 100),
      item('and a longer second line', 72, 686, 12, 150),
      item('end.', 72, 672, 12, 20),
    ])
    expect(p!.box).toEqual({ x0: 72, x1: 222, top: 712, bottom: 672, h: 12 })
  })

  it('box.h is the height most characters are set in, and a raised small piece does not raise the top', () => {
    const [p] = groupIntoParagraphs(1, [
      item('showed a strong effect', 72, 700, 12, 130),
      item('3', 202, 704, 6.5, 3.5),
      item('across all groups.', 209, 700, 12, 100),
    ])
    expect(p!.box).toEqual({ x0: 72, x1: 309, top: 712, bottom: 700, h: 12 })
  })

  it('the raised small "3" after "effect" has sup: true; the other ranges do not', () => {
    const [p] = groupIntoParagraphs(1, [
      item('showed a strong effect', 72, 700, 12, 130),
      item('3', 202, 704, 6.5, 3.5), // raised by 4
      item('across all groups.', 209, 700, 12, 100),
    ])
    expect(p!.ranges!.map((r) => r.sup)).toEqual([undefined, true, undefined])
    expect(p!.text).toBe('showed a strong effect3 across all groups.')
  })

  it('a lowered subscript and a small piece on the baseline are not sup', () => {
    const [p] = groupIntoParagraphs(1, [
      item('Water is H', 72, 700, 12, 60),
      item('2', 132, 697, 7, 4), // lowered by 3
      item('O and', 136, 700, 12, 30),
      item('SMALL', 170, 700, 7, 25), // small but on the baseline
      item('CAPS', 199, 701, 7, 20), // small, 1 unit of baseline jitter (under 0.1 x 12)
      item('here.', 223, 700, 12, 30),
    ])
    expect(p!.ranges!.some((r) => r.sup)).toBe(false)
  })

  it('stays fast on 20,000 items (no quadratic step)', () => {
    const items: PdfTextItem[] = []
    for (let r = 0; r < 400; r++) {
      for (let c = 0; c < 25; c++) items.push(item('word', 50 + c * 8, 780 - r * 2, 1.6, 6))
      for (let c = 0; c < 25; c++) items.push(item('word', 320 + c * 8, 780 - r * 2, 1.6, 6))
    }
    const t0 = performance.now()
    const paras = groupIntoParagraphs(1, items)
    expect(performance.now() - t0).toBeLessThan(1500)
    expect(paras.reduce((n, p) => n + p.itemIndexes.length, 0)).toBe(20_000)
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

  it('maps a sentence spanning two items to both item indexes, and others to only their items (with exact parts)', () => {
    const { spans } = buildPdfItems([...page1, ...page2])
    expect(spans.every((s) => s.source !== undefined)).toBe(true) // `source` is checked in 'records the source slice ...'
    expect(spans.map(({ page, itemIndexes, parts }) => ({ page, itemIndexes, parts }))).toEqual([
      { page: 1, itemIndexes: [0, 1], parts: [{ itemIndex: 0, from: 0, to: 31 }, { itemIndex: 1, from: 0, to: 32 }] },
      // "The second paragraph has two sentences. It": sentence 1 ends at the full stop, sentence 2 starts at "It".
      { page: 1, itemIndexes: [2], parts: [{ itemIndex: 2, from: 0, to: 39 }] },
      { page: 1, itemIndexes: [2, 3], parts: [{ itemIndex: 2, from: 40, to: 42 }, { itemIndex: 3, from: 0, to: 18 }] },
      { page: 2, itemIndexes: [0], parts: [{ itemIndex: 0, from: 0, to: 32 }] },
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

/** Page 1 of tests/fixtures/list.pdf as PDF.js reports it: markers are separate runs, then a blank run, then the text. */
const LIST = [
  item('Consider the following agreement between two parties:', 72, 716),
  item('1.', 90, 702, 12, 10),
  item(' ', 100, 702, 12, 8),
  item('Ajay pays an upfront fee of Rs.50,000 to Venu, which Venu', 108, 702),
  item('keeps whatever Ajay pays', 108, 688),
  item('2.', 90, 674, 12, 10),
  item(' ', 100, 674, 12, 8),
  item('Against this fees, Venu agrees to sell the land after 6 months to Ajay', 108, 674),
  item('3.', 90, 660, 12, 10),
  item(' ', 100, 660, 12, 8),
  item('The price of the sale( which will take place after 6 months) is fixed', 108, 660),
  item('today at Rs.500,000/-', 108, 646),
]
const ITEM3 = '3. The price of the sale( which will take place after 6 months) is fixed today at Rs.500,000/-'
const BULLETS = [
  item('Bullets follow.', 72, 618),
  item('o', 90, 604, 12, 6.7),
  item('Spot markets settle now', 108, 604),
  item('\u2022', 90, 590, 12, 4.2),
  item('Forward markets settle later', 108, 590),
  item('\uf0b7', 90, 576, 12, 4.2),
  item('Options settle at expiry', 108, 576),
  item('a)', 90, 562, 12, 10.7),
  item('An option is a right, not a duty', 108, 562),
]
const PROSE = item('He scored 3. Then he left. In 2009 prices rose 2. The next year fell.', 72, 700)

describe('list markers', () => {
  it('starts a paragraph at each separate ordinal marker', () => {
    const paras = groupIntoParagraphs(1, LIST)
    expect(paras).toHaveLength(4)
    expect(paras[1]!.text.startsWith('1. Ajay')).toBe(true)
    expect(paras[1]!.text.endsWith('whatever Ajay pays')).toBe(true)
    expect(paras[1]!.marker).toEqual({ end: 2, kind: 'ordinal' })
    expect(paras[0]!.marker).toBeUndefined()
  })

  it('keeps wrapped continuation lines in their item', () => {
    const paras = groupIntoParagraphs(1, LIST)
    expect(paras[3]!.text).toBe(ITEM3)
    expect(paras[3]!.marker).toEqual({ end: 2, kind: 'ordinal' })
  })

  it('bullets and lettered items each start a paragraph', () => {
    const paras = groupIntoParagraphs(1, BULLETS)
    expect(paras.map((p) => p.text)).toEqual([
      'Bullets follow.',
      'o Spot markets settle now',
      '\u2022 Forward markets settle later',
      '\uf0b7 Options settle at expiry',
      'a) An option is a right, not a duty',
    ])
    expect(paras.map((p) => p.marker)).toEqual([
      undefined,
      { end: 1, kind: 'bullet' },
      { end: 1, kind: 'bullet' },
      { end: 1, kind: 'bullet' },
      { end: 2, kind: 'ordinal' },
    ])
  })

  it('inline "rose 2. The" in one piece is not a marker', () => {
    const paras = groupIntoParagraphs(1, [PROSE])
    expect(paras).toHaveLength(1)
    expect(paras[0]!.marker).toBeUndefined()
  })

  it('a line starting with a separate "2." at word spacing (0.25 em) is not a marker', () => {
    const paras = groupIntoParagraphs(1, [
      item('The price went up by', 72, 700),
      item('2.', 72, 686, 12, 10),
      item('percent in the year.', 85, 686), // 3 units = 0.25 em after "2."
    ])
    expect(paras).toHaveLength(1)
    expect(paras[0]!.marker).toBeUndefined()
  })

  it('markers with a wide hanging indent (1.5 em) do not form a column', () => {
    // Marker ends at x 100, text starts at x 118: wider than a fragment gap, so marker and text are separate fragments,
    // and the markers alone would look like a narrow column left of the item texts.
    const paras = groupIntoParagraphs(1, [
      item('An intro line that runs across the whole width of the text block.', 72, 716, 12, 400),
      item('1.', 90, 702, 12, 10),
      item('First item text that is long enough', 118, 702),
      item('2.', 90, 688, 12, 10),
      item('Second item text that is long enough', 118, 688),
      item('3.', 90, 674, 12, 10),
      item('Third item text that is long enough', 118, 674),
    ])
    expect(paras.map((p) => p.text)).toEqual([
      'An intro line that runs across the whole width of the text block.',
      '1. First item text that is long enough',
      '2. Second item text that is long enough',
      '3. Third item text that is long enough',
    ])
  })

  it('two columns with a list each read left items then right items', () => {
    const left = (n: number, y: number) => [item(`${n}.`, 50, y, 12, 10), item(`Left item ${n} text.`, 68, y, 12, 150)]
    const right = (n: number, y: number) => [item(`${n}.`, 320, y, 12, 10), item(`Right item ${n} text.`, 338, y, 12, 150)]
    const items = [...left(1, 700), ...right(1, 700), ...left(2, 686), ...right(2, 686), ...left(3, 672), ...right(3, 672)]
    expect(groupIntoParagraphs(1, items).map((p) => p.text)).toEqual([
      '1. Left item 1 text.',
      '2. Left item 2 text.',
      '3. Left item 3 text.',
      '1. Right item 1 text.',
      '2. Right item 2 text.',
      '3. Right item 3 text.',
    ])
  })

  it('two columns with a wide hanging indent (1.5 em): each column reads its items with their own markers', () => {
    // A word-processor default list in two columns: marker at x 50 / 320, text at x 78 / 348 (gap 18 = 1.5 em), so
    // each marker is a fragment of its own, and the right column's markers sit inside the gap between the columns.
    const items: PdfTextItem[] = []
    for (let n = 1; n <= 4; n++) {
      const y = 716 - 14 * n
      items.push(item(`${n}.`, 50, y, 12, 10), item(`Left item ${n} text here.`, 78, y))
      items.push(item(`${n}.`, 320, y, 12, 10), item(`Right item ${n} text here.`, 348, y))
    }
    const paras = groupIntoParagraphs(1, items)
    expect(paras.map((p) => p.text)).toEqual([
      ...[1, 2, 3, 4].map((n) => `${n}. Left item ${n} text here.`),
      ...[1, 2, 3, 4].map((n) => `${n}. Right item ${n} text here.`),
    ])
    expect(paras.every((p) => p.marker?.kind === 'ordinal')).toBe(true)
    const texts = buildPdfItems(paras).items.map((i) => i.text)
    expect(texts.some((t) => /^\d\.$/.test(t))).toBe(false)
  })

  it('known false positive: a line starting with a separate initial ("J.") at a gap of 0.4 em or more', () => {
    // Documents current behaviour (pdf-text.ts header, limits): "J." is an ordinal marker, so the line starts a paragraph.
    const paras = groupIntoParagraphs(1, [
      item('The best-selling author of the series is', 72, 700),
      item('J.', 72, 686, 12, 8),
      item('K. Rowling, who wrote it in cafes.', 85, 686), // 5 units = 0.42 em
    ])
    expect(paras.map((p) => p.text)).toEqual(['The best-selling author of the series is', 'J. K. Rowling, who wrote it in cafes.'])
    expect(paras[1]!.marker).toEqual({ end: 2, kind: 'ordinal' })
    expect(markerKind('vivid.')).toBe('ordinal') // a word made of Roman-numeral letters (also "civil.", "mix.", "MD.")
  })

  it('known limit: a prose line right after the last item at the same line pitch joins that item', () => {
    const paras = groupIntoParagraphs(1, [
      item('1.', 90, 702, 12, 10),
      item('First item.', 108, 702),
      item('2.', 90, 688, 12, 10),
      item('Second item.', 108, 688),
      item('Prose that follows the list.', 72, 674),
    ])
    expect(paras.map((p) => p.text)).toEqual(['1. First item.', '2. Second item. Prose that follows the list.'])
  })

  it('markerKind', () => {
    expect(markerKind('iv.')).toBe('ordinal')
    expect(markerKind('(a)')).toBe('ordinal')
    expect(markerKind('12)')).toBe('ordinal')
    expect(markerKind('o')).toBe('bullet')
    expect(markerKind('O')).toBe('bullet')
    expect(markerKind('\u2022')).toBe('bullet')
    expect(markerKind('\uf0b7')).toBe('bullet')
    expect(markerKind('10.5')).toBeNull()
    expect(markerKind('Ajay')).toBeNull()
    expect(markerKind('1234.')).toBeNull()
    expect(markerKind('a')).toBeNull()
  })
})

describe('buildPdfItems with list markers', () => {
  const MARKER_ONLY = /^\(?[\divxlcdma-z]{1,6}[.)]$/i

  it('reads each item as its own sentence, the ordinal spoken and the band starting at the marker', () => {
    const { items, spans } = buildPdfItems(groupIntoParagraphs(1, LIST))
    expect(items.map((i) => i.text)).toEqual([
      'Consider the following agreement between two parties:',
      '1. Ajay pays an upfront fee of Rs.50,000 to Venu, which Venu keeps whatever Ajay pays',
      '2. Against this fees, Venu agrees to sell the land after 6 months to Ajay',
      ITEM3,
    ])
    expect(spans[2]!.itemIndexes).not.toContain(8) // the "3." piece
    expect(spans[2]!.itemIndexes).toContain(5) // its own "2."
    expect(spans[1]!.parts![0]).toEqual({ itemIndex: 1, from: 0, to: 2 })
    expect(items.some((i) => MARKER_ONLY.test(i.text))).toBe(false)
    expect(items.map((i) => i.paragraph)).toEqual([0, 1, 2, 3])
  })

  it('a bullet is in the band but not spoken; a lettered item is spoken', () => {
    const { items, spans } = buildPdfItems(groupIntoParagraphs(1, BULLETS))
    expect(items.map((i) => i.text)).toEqual([
      'Bullets follow.',
      'Spot markets settle now',
      'Forward markets settle later',
      'Options settle at expiry',
      'a) An option is a right, not a duty',
    ])
    expect(spans[1]!.parts![0]).toEqual({ itemIndex: 1, from: 0, to: 1 })
    expect(spans[1]!.source!.cuts).toEqual([{ start: 0, end: 1 }])
    expect(items.some((i) => MARKER_ONLY.test(i.text))).toBe(false)
  })

  it('the prose line splits exactly as before', () => {
    expect(buildPdfItems(groupIntoParagraphs(1, [PROSE])).items.map((i) => i.text)).toEqual([
      'He scored 3.',
      'Then he left.',
      'In 2009 prices rose 2.',
      'The next year fell.',
    ])
  })

  it('records the source slice of each sentence and applies extra cuts', () => {
    const paras = groupIntoParagraphs(1, [item('See x.org/a. Next one.', 72, 700)])
    const { items, spans } = buildPdfItems(paras, { cuts: () => [{ start: 4, end: 11 }] })
    expect(items.map((i) => i.text)).toEqual(['See.', 'Next one.'])
    expect(spans[0]!.source).toEqual({ para: paras[0], start: 0, end: 12, cuts: [{ start: 4, end: 11 }] })
  })

  it('keeps a sentence that is only digits ("42."): a digit is speakable', () => {
    const { items } = buildPdfItems(groupIntoParagraphs(1, [item('The answer is below. 42. That is all.', 72, 700)]))
    expect(items.map((i) => i.text)).toEqual(['The answer is below.', '42.', 'That is all.'])
  })

  it('a span with no overlapping range still carries its source', () => {
    const para: PdfParagraph = { page: 1, text: 'One.', itemIndexes: [3], ranges: [] }
    const { spans } = buildPdfItems([para])
    expect(spans).toEqual([{ page: 1, itemIndexes: [3], source: { para, start: 0, end: 4, cuts: [] } }])
  })

  const URLS_ONLY: TextSkip = { urls: true, citations: false, parentheses: false, brackets: false, braces: false }

  it('Auto-Skip cuts: a URL is not spoken but its item stays in the band', () => {
    const paras = groupIntoParagraphs(1, [item('Read ', 72, 700), item('https://a.org.', 102, 700), item(' Then go.', 186, 700)])
    const { items, spans } = buildPdfItems(paras, { cuts: (p) => textCuts(p.text, URLS_ONLY) })
    expect(items.map((i) => i.text)).toEqual(['Read.', 'Then go.'])
    expect(spans[0]!.itemIndexes).toEqual([0, 1])
    expect(spans[0]!.parts).toEqual([{ itemIndex: 0, from: 0, to: 4 }, { itemIndex: 1, from: 0, to: 14 }])
  })

  it('Auto-Skip cuts: a sentence that is only a URL gives no item', () => {
    const paras = groupIntoParagraphs(1, [item('https://a.org.', 72, 700)])
    expect(buildPdfItems(paras, { cuts: (p) => textCuts(p.text, URLS_ONLY) })).toEqual({ items: [], spans: [] })
  })

  it('drops a sentence with no letter or digit left to speak', () => {
    const paras = groupIntoParagraphs(1, [item('x.org. Kept.', 72, 700)])
    const { items, spans } = buildPdfItems(paras, { cuts: () => [{ start: 0, end: 5 }] })
    expect(items.map((i) => i.text)).toEqual(['Kept.'])
    expect(items[0]!.id).toBe(0)
    expect(spans).toHaveLength(1)
  })
})

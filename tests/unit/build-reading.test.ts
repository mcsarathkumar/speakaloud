import { describe, expect, it } from 'vitest'
import { buildReading, mapSentenceIndex, pageText, paragraphOrder } from '../../src/pdf/build-reading'
import { groupIntoParagraphs, type PdfTextItem } from '../../src/pdf/pdf-text'
import { buildPdfItems } from '../../src/pdf/pdf-items'
import { classifyBlocks, type PdfPageText } from '../../src/pdf/skip-blocks'
import { DEFAULT_SKIP, type SkipSettings } from '../../src/shared/settings'
import { buildSentenceIndex, sentenceAt } from '../../src/pdf/sentence-map'

/** A text item at (x, y) (PDF user space: y grows upwards), font size `h`, ~0.5 em per character. */
const item = (str: string, x: number, y: number, h = 12, width = str.length * h * 0.5): PdfTextItem => ({
  str,
  transform: [h, 0, 0, h, x, y],
  width,
  height: h,
})

const HEADER = 'Chapter 3 Options and Futures'
const FURNITURE = (n: number): PdfTextItem[] => [item(HEADER, 72, 760, 9), item('Study notes', 500, 760, 9)]
const PAGE_NO = (n: number): PdfTextItem => item(String(n), 300, 40, 10)

/**
 * Three US Letter pages built like list.pdf: a running header and a page number on each, body paragraphs of 14 pt
 * line pitch, plus a URL, a raised footnote reference and its footnote on page 1.
 */
function fixture(): PdfPageText[] {
  const p1: PdfTextItem[] = [
    ...FURNITURE(1),
    item('See https://example.org/a for the notes.', 72, 700),
    item('Its second line ends.', 72, 686),
    item('A third line closes it.', 72, 672),
    item('The effect', 72, 630, 12, 60),
    item('3', 132, 634, 6.5, 3.5), // raised footnote reference
    item('is large. It holds.', 140, 630, 12, 110),
    item('More of this paragraph follows.', 72, 616),
    item('And it ends here.', 72, 602),
    item('3 A footnote about the effect.', 72, 90, 8),
    PAGE_NO(1),
  ]
  const body = (lines: string[]) => lines.map((l, i) => item(l, 72, 700 - 14 * i))
  const p2: PdfTextItem[] = [...FURNITURE(2), ...body(['Page two has one paragraph.', 'Its lines run on', 'for a while', 'and stop.']), PAGE_NO(2)]
  const p3: PdfTextItem[] = [...FURNITURE(3), ...body(['Page three ends here.', 'Its lines run on', 'for a while', 'and stop.']), PAGE_NO(3)]
  return [p1, p2, p3].map((items, i) => ({ page: i + 1, height: 792, y0: 0, paras: groupIntoParagraphs(i + 1, items) }))
}

const build = (skip: SkipSettings) => {
  const pages = fixture()
  const blocks = classifyBlocks(pages)
  return { pages, blocks, order: paragraphOrder(pages), ...buildReading(pages, blocks, skip) }
}
const texts = (r: { items: { text: string }[] }) => r.items.map((i) => i.text)

describe('buildReading', () => {
  it('default skip: no page numbers, header, footnote text, footnote reference or URL', () => {
    const r = build(DEFAULT_SKIP)
    expect(texts(r)).toEqual([
      'See for the notes.',
      'Its second line ends.',
      'A third line closes it.',
      'The effect is large.',
      'It holds.',
      'More of this paragraph follows.',
      'And it ends here.',
      'Page two has one paragraph.',
      'Its lines run on for a while and stop.',
      'Page three ends here.',
      'Its lines run on for a while and stop.',
    ])
    for (const t of texts(r)) {
      expect(['1', '2', '3']).not.toContain(t)
      expect(t).not.toContain('Chapter 3')
      expect(t).not.toContain('footnote')
      expect(t).not.toContain('example.org')
    }
    expect(r.items.map((i) => i.id)).toEqual(r.items.map((_, i) => i))
    expect(r.spans).toHaveLength(r.items.length)
  })

  it('headers off brings the header back on every page', () => {
    const r = build({ ...DEFAULT_SKIP, headers: false })
    expect(texts(r).filter((t) => t.includes(HEADER))).toHaveLength(3)
    expect(texts(r)[0]).toContain(HEADER)
  })

  it('footers off reads the page numbers', () => {
    expect(texts(build({ ...DEFAULT_SKIP, footers: false })).filter((t) => /^[123]$/.test(t))).toEqual(['1', '2', '3'])
  })

  it('footnotes off reads the footnote and keeps its reference', () => {
    const t = texts(build({ ...DEFAULT_SKIP, footnotes: false }))
    expect(t).toContain('The effect3 is large.')
    expect(t.some((x) => x.includes('A footnote about the effect.'))).toBe(true)
  })

  it('urls off reads the URL', () => {
    expect(texts(build({ ...DEFAULT_SKIP, urls: false }))[0]).toBe('See https://example.org/a for the notes.')
  })

  it('text cuts reach the spoken text (parentheses)', () => {
    const pages = fixture()
    pages[1]!.paras = groupIntoParagraphs(2, ['Page two (an aside here) has one paragraph.', 'Its lines run on', 'for a while', 'and stop.'].map((l, i) => item(l, 72, 700 - 14 * i)))
    const blocks = classifyBlocks(pages)
    expect(texts(buildReading(pages, blocks, { ...DEFAULT_SKIP, parentheses: true }))).toContain('Page two has one paragraph.')
    expect(texts(buildReading(pages, blocks, DEFAULT_SKIP))).toContain('Page two (an aside here) has one paragraph.')
  })

  it('tables and formulas are skipped only when switched on', () => {
    const pages = fixture()
    // one call per paragraph: each is its own paragraph whatever the line-gap rule makes of so few lines
    const lines = ['Page two has one paragraph.', 'Its lines run on', 'for a while', 'and stop.'].map((l, i) => item(l, 72, 700 - 14 * i))
    pages[1]!.paras = [lines, [item('12.5 13.1 (4.2) 7.0 8.8', 72, 600)], [item('E = m c 2', 72, 540)]].flatMap((l) => groupIntoParagraphs(2, l))
    const blocks = classifyBlocks(pages)
    expect(blocks.kinds[1]).toEqual([null, 'table', 'formula'])
    const all = texts(buildReading(pages, blocks, DEFAULT_SKIP))
    expect(all).toContain('E = m c 2')
    expect(all.some((t) => t.startsWith('12.5'))).toBe(true)
    const onlyTables = texts(buildReading(pages, blocks, { ...DEFAULT_SKIP, tables: true }))
    expect(onlyTables).toContain('E = m c 2')
    expect(onlyTables.some((x) => x.startsWith('12.5'))).toBe(false)
    const onlyFormulas = texts(buildReading(pages, blocks, { ...DEFAULT_SKIP, formulas: true }))
    expect(onlyFormulas).not.toContain('E = m c 2')
    expect(onlyFormulas.some((x) => x.startsWith('12.5'))).toBe(true)
    const t = texts(buildReading(pages, blocks, { ...DEFAULT_SKIP, tables: true, formulas: true }))
    expect(t).not.toContain('E = m c 2')
    expect(t.some((x) => x.startsWith('12.5'))).toBe(false)
  })
})

describe('paragraphOrder', () => {
  it('numbers every paragraph of every page in reading order', () => {
    const pages = fixture()
    const order = paragraphOrder(pages)
    const all = pages.flatMap((p) => p.paras)
    expect(all.map((p) => order.get(p))).toEqual(all.map((_, i) => i))
  })
})

describe('mapSentenceIndex', () => {
  it('the same sentence keeps its key: it maps to its new index', () => {
    const a = build(DEFAULT_SKIP)
    const b = { ...a, ...buildReading(a.pages, a.blocks, { ...DEFAULT_SKIP, headers: false }) }
    const old = texts(a).indexOf('The effect is large.')
    const next = mapSentenceIndex(a.spans, b.spans, old, a.order)
    expect(texts(b)[next]).toBe('The effect is large.')
    expect(next).toBe(old + 1) // the page 1 header now comes first
    // every sentence of the old reading maps onto itself
    texts(a).forEach((t, i) => expect(texts(b)[mapSentenceIndex(a.spans, b.spans, i, a.order)]).toBe(t))
  })

  it('a sentence whose paragraph is skipped now moves to the next kept sentence', () => {
    const a = build({ ...DEFAULT_SKIP, footnotes: false, footers: false })
    const b = { ...a, ...buildReading(a.pages, a.blocks, DEFAULT_SKIP) }
    expect(texts(b)[mapSentenceIndex(a.spans, b.spans, texts(a).findIndex((t) => t.includes('A footnote')), a.order)]).toBe('Page two has one paragraph.')
    expect(texts(b)[mapSentenceIndex(a.spans, b.spans, texts(a).indexOf('1'), a.order)]).toBe('Page two has one paragraph.')
  })

  it('a later sentence in the same paragraph is found by its start', () => {
    const a = build({ ...DEFAULT_SKIP, footnotes: false })
    const b = { ...a, ...buildReading(a.pages, a.blocks, DEFAULT_SKIP) }
    expect(texts(b)[mapSentenceIndex(a.spans, b.spans, texts(a).indexOf('It holds.'), a.order)]).toBe('It holds.')
  })

  it('past the end of the new reading: the last index', () => {
    const a = build({ ...DEFAULT_SKIP, footers: false })
    const b = { ...a, ...buildReading(a.pages, a.blocks, DEFAULT_SKIP) }
    const last = texts(a).length - 1
    expect(texts(a)[last]).toBe('3')
    expect(mapSentenceIndex(a.spans, b.spans, last, a.order)).toBe(texts(b).length - 1)
  })

  it('fewer new items: always in range', () => {
    const a = build({ ...DEFAULT_SKIP, headers: false, footers: false, footnotes: false })
    const b = { ...a, ...buildReading(a.pages, a.blocks, DEFAULT_SKIP) }
    expect(b.spans.length).toBeLessThan(a.spans.length)
    for (let i = 0; i < a.spans.length; i++) {
      const j = mapSentenceIndex(a.spans, b.spans, i, a.order)
      expect(j).toBeGreaterThanOrEqual(0)
      expect(j).toBeLessThan(b.spans.length)
    }
  })

  it('without a source: min(oldIndex, newSpans.length - 1)', () => {
    const paras = groupIntoParagraphs(1, [item('One. Two. Three. Four.', 72, 700)]).map((p) => ({ ...p, ranges: undefined }))
    const old = buildPdfItems(paras).spans
    expect(old.every((s) => !s.source)).toBe(true)
    const order = new Map()
    expect(mapSentenceIndex(old, old.slice(0, 2), 3, order)).toBe(1)
    expect(mapSentenceIndex(old, old, 2, order)).toBe(2)
    expect(mapSentenceIndex(old, [], 2, order)).toBe(0)
    expect(mapSentenceIndex([], old, 5, order)).toBe(3)
  })
})

describe('pageText', () => {
  it('takes the height and the bottom edge y0 from page.view', () => {
    expect(pageText(4, [0, 0, 612, 792], [])).toEqual({ page: 4, height: 792, y0: 0, paras: [] })
    expect(pageText(1, [0, 100, 612, 892], [])).toEqual({ page: 1, height: 792, y0: 100, paras: [] })
  })

  it('a page box with a non-zero origin still finds its header and page number', () => {
    const shift = 100
    const pages = [1, 2, 3].map((n) =>
      pageText(n, [0, shift, 612, 792 + shift], groupIntoParagraphs(n, [
        item(HEADER, 72, 760 + shift, 9),
        ...['Body text of page.', 'It runs on', 'for some lines', 'and stops.'].map((l, i) => item(l, 72, 700 + shift - 14 * i)),
        item(String(n), 300, 40 + shift, 10),
      ])),
    )
    expect(classifyBlocks(pages).kinds.map((k) => [k[0], k.at(-1)])).toEqual([['header', 'footer'], ['header', 'footer'], ['header', 'footer']])
  })
})

describe('pointer targets of text that is not read', () => {
  it('a sentence dropped from speech (citation only) points to a neighbouring sentence; a skipped header points to none', () => {
    const line = 'First one here. (Smith, 2001; Jones, 2002). Last one here.'
    const pages = [1, 2, 3].map((n) => pageText(n, [0, 0, 612, 792], groupIntoParagraphs(n, [
      item(HEADER, 72, 760, 9),
      item(line, 72, 700), item('Its lines run on', 72, 686), item('for a while', 72, 672), item('and stop.', 72, 658),
      item(String(n), 300, 40, 10),
    ])))
    const r = buildReading(pages, classifyBlocks(pages), { ...DEFAULT_SKIP, citations: true })
    expect(texts(r).slice(0, 2)).toEqual(['First one here.', 'Last one here.'])
    const index = buildSentenceIndex(r.spans)
    const headerItem = 0
    const lineItem = 1
    for (let offset = 0; offset < line.length; offset++) {
      const at = sentenceAt(index, 1, lineItem, offset)
      expect(at === 0 || at === 1, `offset ${offset}`).toBe(true)
    }
    expect(sentenceAt(index, 1, lineItem, line.indexOf('Smith'))).toBeDefined()
    expect(sentenceAt(index, 1, lineItem, line.indexOf('Jones'))).toBe(1) // nearer the next sentence
    expect(sentenceAt(index, 1, headerItem, 3)).toBeUndefined()
    expect(sentenceAt(index, 1, headerItem)).toBeUndefined()
  })
})

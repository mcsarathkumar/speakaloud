import { describe, expect, it } from 'vitest'
import { classifyBlocks, isPageNumber, looksLikeFormula, looksLikeTable, type PdfPageText } from '../../src/pdf/skip-blocks'
import type { ParaBox, PdfParagraph, PdfItemRange } from '../../src/pdf/pdf-text'

const H = 792 // US Letter; the margin bands are max(0.08 x 792, 36) = 63.36 high: y >= 728.64 and y <= 63.36

/** A paragraph with `text` and the given box (defaults: x 72..540, one 12 pt line at baseline `bottom`). */
const para = (text: string, b: Partial<ParaBox> & { bottom: number }, extra: Partial<PdfParagraph> = {}): PdfParagraph => {
  const h = b.h ?? 12
  const box: ParaBox = { x0: 72, x1: 540, top: b.bottom + h, h, ...b }
  return { page: 0, text, itemIndexes: [], box, ...extra }
}

const BODY = 'Body text of an ordinary paragraph that runs across the full width of the page and goes on.'
/** Body paragraphs filling the page from y 690 down to `lowest` (each two lines, 12 pt). */
const body = (lowest = 200): PdfParagraph[] => {
  const out: PdfParagraph[] = []
  for (let y = 690; y >= lowest; y -= 40) out.push(para(BODY, { bottom: y, top: y + 26 }))
  return out
}
const page = (n: number, paras: PdfParagraph[]): PdfPageText => ({ page: n, height: H, paras: paras.map((p) => ({ ...p, page: n })) })
/** `count` pages: `extra(n)` adds paragraphs (before/after the body as returned) to page n (1-based). */
const doc = (count: number, extra: (n: number) => { head?: PdfParagraph[]; tail?: PdfParagraph[] }): PdfPageText[] =>
  Array.from({ length: count }, (_, i) => {
    const { head = [], tail = [] } = extra(i + 1)
    return page(i + 1, [...head, ...body(), ...tail])
  })
const header = (text: string, x0 = 72) => para(text, { bottom: 750, h: 9, x0, x1: x0 + 200 })
const footerNo = (n: number | string) => para(String(n), { bottom: 40, h: 10, x0: 300, x1: 312 })

const kindsOf = (pages: PdfPageText[]) => classifyBlocks(pages).kinds
/** Kind of the first / last paragraph of every page. */
const firstKinds = (pages: PdfPageText[]) => kindsOf(pages).map((k) => k[0])
const lastKinds = (pages: PdfPageText[]) => kindsOf(pages).map((k) => k.at(-1))

describe('isPageNumber', () => {
  it('"Page 3 of 9", "- 3 -", "iv" are page numbers; "2009 sales" is not', () => {
    for (const s of ['Page 3 of 9', '- 3 -', 'iv', '12', 'page 4', 'PAGE 12 / 40', '3/9', '– 7 –', 'XII']) expect(isPageNumber(s), s).toBe(true)
    for (const s of ['2009 sales', '12345', 'Page three', 'Chapter 3', '3 of', '- 3', '']) expect(isPageNumber(s), s).toBe(false)
  })

  it('Roman numerals must be valid and in one case: words made of numeral letters are not page numbers', () => {
    for (const s of ['i', 'I', 'ii', 'iv', 'ix', 'xiv', 'XIX', 'xl', 'mcm', 'MCMXC', 'Page xii', 'mix']) expect(isPageNumber(s), s).toBe(true)
    for (const s of ['Mix', 'Did', 'CIVIL', 'civil', 'Vivid', 'vivid', 'MILD', 'mild', 'Dim', 'dim', 'iiii', 'vx', 'Xi', 'mmmdccclxxxviii'])
      expect(isPageNumber(s), s).toBe(false)
  })
})

describe('classifyBlocks: headers and footers', () => {
  it('page numbers 1..5 in the bottom band are footers', () => {
    const pages = doc(5, (n) => ({ tail: [footerNo(n)] }))
    expect(lastKinds(pages)).toEqual(['footer', 'footer', 'footer', 'footer', 'footer'])
    expect(kindsOf(pages).flat().filter((k) => k !== null)).toHaveLength(5)
  })

  it('a running header on 3 of 10 pages is a header; on only 2 of 10 pages it is kept', () => {
    const on3 = doc(10, (n) => ({ head: n <= 3 ? [header('Chapter 3 Options and Futures')] : [] }))
    expect(firstKinds(on3).slice(0, 3)).toEqual(['header', 'header', 'header'])
    const on2 = doc(10, (n) => ({ head: n <= 2 ? [header('Chapter 3 Options and Futures')] : [] }))
    expect(firstKinds(on2).slice(0, 2)).toEqual([null, null])
  })

  it('on 2 of 3 pages it is a header (fewer than 6 pages: at least half of them)', () => {
    const pages = doc(3, (n) => ({ head: n <= 2 ? [header('Study notes')] : [] }))
    expect(firstKinds(pages).slice(0, 2)).toEqual(['header', 'header'])
    // 2 of 5 pages is under half: kept.
    const five = doc(5, (n) => ({ head: n <= 2 ? [header('Study notes')] : [] }))
    expect(firstKinds(five).slice(0, 2)).toEqual([null, null])
  })

  it('the text compares with digits as "#": "Chapter 3" and "Chapter 4" recur; other words do not', () => {
    const pages = doc(4, (n) => ({ head: [header(n === 1 ? 'Chapter 1   notes' : n === 2 ? 'Chapter 2 notes ' : `Section ${n} notes`)] }))
    expect(firstKinds(pages)).toEqual(['header', 'header', 'header', 'header'])
    const odd = doc(10, (n) => ({ head: [header(n <= 2 ? `Chapter ${n} notes` : `Section ${n * 7} notes`)] }))
    expect(firstKinds(odd).slice(0, 2)).toEqual([null, null])
  })

  it('odd/even alternating headers (different x) are headers', () => {
    const pages = doc(10, (n) => ({ head: [n % 2 ? header('A Study of Options', 340) : header('Jane Author', 72)] }))
    expect(firstKinds(pages)).toEqual(Array(10).fill('header'))
  })

  it('the same text at a different height (more than 2% of the page) does not recur', () => {
    const pages = doc(6, (n) => ({ head: [para('Running title', { bottom: n <= 3 ? 750 : 770, h: 9 })] }))
    // Each height is on 3 pages: still a header. Spread over 6 heights it is not.
    expect(firstKinds(pages)).toEqual(Array(6).fill('header'))
    const spread = doc(4, (n) => ({ head: [para('Running title', { bottom: 713 + n * 17, h: 9 })] })) // 17 > 15.84 apart
    expect(firstKinds(spread)).toEqual(Array(4).fill(null))
  })

  it('a one-off margin note in the top band is kept', () => {
    const pages = doc(10, (n) => ({ head: n === 4 ? [header('Draft: do not circulate')] : [] }))
    expect(kindsOf(pages)[3]![0]).toBeNull()
  })

  it('a 1-page document: the page number pattern alone', () => {
    const pages = [page(1, [header('My Report Title'), ...body(), footerNo(1)])]
    expect(kindsOf(pages)[0]![0]).toBeNull()
    expect(kindsOf(pages)[0]!.at(-1)).toBe('footer')
    expect(kindsOf([page(1, [header('ii'), ...body()])])[0]![0]).toBe('header')
  })

  it('body text near but outside the band is kept, even when it repeats or looks like a page number', () => {
    const pages = doc(5, () => ({
      head: [para('Repeated line', { bottom: 720, top: 732 })], // bottom 720 < 728.64
      tail: [para('12', { bottom: 60, top: 70 })], // top 70 > 63.36
    }))
    expect(firstKinds(pages)).toEqual(Array(5).fill(null))
    expect(lastKinds(pages)).toEqual(Array(5).fill(null))
  })

  it('two-column page: a column-bottom paragraph above the band is not a footer', () => {
    const col = (x0: number, last: string) => [
      para(BODY, { bottom: 600, top: 700, x0, x1: x0 + 220 }),
      para(BODY, { bottom: 400, top: 580, x0, x1: x0 + 220 }),
      para(last, { bottom: 72, top: 120, x0, x1: x0 + 220 }),
    ]
    const pages = doc(4, (n) => ({ head: [], tail: [...col(50, 'The end of the left column.'), ...col(320, `${n}`)] }))
    expect(kindsOf(pages).flat().every((k) => k === null)).toBe(true)
  })

  it('a small page size uses the 36 pt minimum band', () => {
    const small: PdfPageText = { page: 1, height: 300, paras: [para('Body text here.', { bottom: 100 }), para('5', { bottom: 26, h: 8 })] }
    expect(classifyBlocks([small]).kinds[0]).toEqual([null, 'footer']) // top 34 <= 36 (0.08 x 300 = 24)
  })

  it('a paragraph without a box is never a header, footer or footnote', () => {
    const p: PdfParagraph = { page: 1, text: '7', itemIndexes: [] }
    expect(classifyBlocks([{ page: 1, height: H, paras: [p] }]).kinds).toEqual([[null]])
  })
})

describe('classifyBlocks: larger than body text is not furniture by repetition', () => {
  const heading = (text: string, h: number) => para(text, { bottom: 760 - h, h, x0: 72, x1: 300 }) // top 760: in the band

  it('"Question 1".."Question 10" at 14 pt as the first line of 10 pages is read', () => {
    const pages = doc(10, (n) => ({ head: [heading(`Question ${n}`, 14)] }))
    expect(firstKinds(pages)).toEqual(Array(10).fill(null))
  })

  it('"Chapter 1".."Chapter 5" at 18 pt as the first line of 5 pages is read', () => {
    const pages = doc(5, (n) => ({ head: [heading(`Chapter ${n}`, 18)] }))
    expect(firstKinds(pages)).toEqual(Array(5).fill(null))
  })

  it('a running header at body size or up to 1.15x the body height is still a header', () => {
    for (const h of [9, 12, 13.5]) {
      const pages = doc(4, () => ({ head: [heading('Study notes', h)] }))
      expect(firstKinds(pages), `${h} pt`).toEqual(Array(4).fill('header'))
    }
    // 14 > 1.15 x 12 = 13.8
    expect(firstKinds(doc(4, () => ({ head: [heading('Study notes', 14)] })))).toEqual(Array(4).fill(null))
  })

  it('exactly 1.15x the body height is not "clearly larger" (body 20 pt: 23 is a header, 23.5 is read)', () => {
    const big = (n: number, h: number) => page(n, [para('Study notes', { bottom: 750, h }), para(BODY, { bottom: 600, h: 20 }), para(BODY, { bottom: 500, h: 20 })])
    expect(firstKinds([1, 2, 3].map((n) => big(n, 23)))).toEqual(['header', 'header', 'header'])
    expect(firstKinds([1, 2, 3].map((n) => big(n, 23.5)))).toEqual([null, null, null])
  })

  it('a large lone page number in the band is still furniture (the page-number rule ignores size)', () => {
    const pages = doc(3, (n) => ({ head: [heading(`${n}`, 24)], tail: [para(`${n + 10}`, { bottom: 20, h: 24, x0: 300, x1: 330 })] }))
    expect(firstKinds(pages)).toEqual(Array(3).fill('header'))
    expect(lastKinds(pages)).toEqual(Array(3).fill('footer'))
  })
})

describe('classifyBlocks: page box origin (y0)', () => {
  // The page box is [0 30 612 822]: height 792, y0 30. Every y below is in PDF user space (30 above the visible bottom).
  const shifted = (n: number, paras: PdfParagraph[]): PdfPageText => ({ ...page(n, paras), y0: 30 })
  const at = (text: string, bottom: number, h = 12) => para(text, { bottom, h })

  it('a line 70 pt below the visible top on 4 pages is not a header; a real header at the visible top is', () => {
    const pages = [1, 2, 3, 4].map((n) =>
      shifted(n, [at('Running title', 790, 9), at('Section notes', 740), at(BODY, 600), at(BODY, 400), at(`${n}`, 70, 10)]),
    )
    for (const k of kindsOf(pages)) expect(k).toEqual(['header', null, null, null, 'footer'])
  })

  it('recurrence compares heights from each page\'s own y0', () => {
    // The same visible position on 4 pages whose boxes start 0, 30, 60, 90 pt up: user-space y differs by 30 pt each.
    const pages = [0, 30, 60, 90].map((y0, i) => ({ ...page(i + 1, [para('Running title', { bottom: 750 + y0, h: 9 }), ...body().map((p) => ({ ...p, box: { ...p.box!, top: p.box!.top + y0, bottom: p.box!.bottom + y0 } }))]), y0 }))
    expect(firstKinds(pages)).toEqual(['header', 'header', 'header', 'header'])
  })

  it('the footnote zone is measured from the visible bottom too', () => {
    // top 340: 310 above the visible bottom (< 0.4 x 792 = 316.8), but 340 in user space.
    const pages = [shifted(1, [...body().map((p) => ({ ...p, box: { ...p.box!, top: p.box!.top + 30, bottom: p.box!.bottom + 30 } })), para('3 A note.', { bottom: 332, h: 8 })])]
    expect(kindsOf(pages)[0]!.at(-1)).toBe('footnote')
  })
})

describe('classifyBlocks: performance', () => {
  it('1,000 pages with many recurring band lines classify quickly (no quadratic step)', () => {
    const pages = Array.from({ length: 1000 }, (_, i) =>
      page(i + 1, [
        ...[0, 1, 2, 3, 4].map((k) => para(`Section ${i} notes`, { bottom: 730 + k * 10, h: 9 })), // one key, 5,000 candidates
        para(BODY, { bottom: 600, top: 626 }),
        para(`Footer text ${i}`, { bottom: 30, h: 9 }),
      ]),
    )
    const t0 = performance.now()
    const { kinds } = classifyBlocks(pages)
    expect(performance.now() - t0).toBeLessThan(400) // quadratic grouping took 1-1.6 s here
    expect(kinds[500]).toEqual(['header', 'header', 'header', 'header', 'header', null, 'footer'])
  })
})

describe('classifyBlocks: footnotes', () => {
  const note = (text: string, bottom: number, extra: Partial<PdfParagraph> = {}) => para(text, { bottom, h: 8 }, extra)

  it('a small paragraph "3 Smith, J. (2001) Title." at the page bottom is a footnote and footnoteMarks has "3"', () => {
    const footer = para('7', { bottom: 30, h: 12, x0: 300, x1: 307 }) // not small: counts as later only as a footer
    const pages = [page(7, [...body(), note('3 Smith, J. (2001) Title.', 100), footer])]
    const { kinds, footnoteMarks } = classifyBlocks(pages)
    expect(kinds[0]!.slice(-2)).toEqual(['footnote', 'footer'])
    expect([...footnoteMarks.get(7)!]).toEqual(['3'])
  })

  it('its unmarked continuation paragraph is a footnote', () => {
    const pages = [page(1, [...body(), note('3 Smith, J. (2001) Title.', 110), note('continued from the note above, more text.', 96), note('4 Jones, K. Another.', 82)])]
    const { kinds, footnoteMarks } = classifyBlocks(pages)
    expect(kinds[0]!.slice(-3)).toEqual(['footnote', 'footnote', 'footnote'])
    expect([...footnoteMarks.get(1)!].sort()).toEqual(['3', '4'])
  })

  it('a page number between a footnote and its continuation (reading order) does not end it', () => {
    const pages = [page(1, [...body(), note('3 Smith, J. (2001) Title.', 110), footerNo(1), note('continued from the note above.', 96)])]
    expect(kindsOf(pages)[0]!.slice(-3)).toEqual(['footnote', 'footer', 'footnote'])
  })

  it('band paragraphs do not count towards the body height', () => {
    const legal = para('Small print. '.repeat(200), { bottom: 20, top: 60, h: 8 }) // 2,600 characters of 8 pt in the band
    const pages = [page(1, [...body(), note('3 Smith, J. (2001) Title.', 100), legal])]
    expect(kindsOf(pages)[0]!.at(-2)).toBe('footnote')
  })

  it('an unmarked small paragraph that does not follow a footnote is not one', () => {
    const pages = [page(1, [...body(), note('Source: company filings.', 100)])]
    expect(kindsOf(pages)[0]!.at(-1)).toBeNull()
    expect(classifyBlocks(pages).footnoteMarks.get(1)).toBeUndefined()
  })

  it('a small caption above body text is not a footnote', () => {
    const pages = [page(1, [...body(300), note('1 Figure caption: sample sizes by group.', 250), para(BODY, { bottom: 200, top: 226 })])]
    expect(kindsOf(pages)[0]!.at(-2)).toBeNull()
  })

  it('a small marked paragraph in the upper 60% of the page is not a footnote', () => {
    const pages = [page(1, [para(BODY, { bottom: 600, top: 626 }), note('2 A side remark set small.', 330)])]
    expect(kindsOf(pages)[0]![1]).toBeNull() // top 338 >= 0.4 x 792 = 316.8
  })

  it('text not smaller than 0.85 x the body height is not a footnote', () => {
    const pages = [page(1, [...body(), para('3 Smith, J. (2001) Title.', { bottom: 100, h: 10.5 })])]
    expect(kindsOf(pages)[0]!.at(-1)).toBeNull() // 10.5 >= 0.85 x 12 = 10.2
    const smaller = [page(1, [...body(), para('3 Smith, J. (2001) Title.', { bottom: 100, h: 10 })])]
    expect(kindsOf(smaller)[0]!.at(-1)).toBe('footnote')
  })

  it('the body height is the character-weighted median of the non-band paragraphs', () => {
    // More 9 pt paragraphs than 12 pt ones, but most characters are 12 pt: the body height is 12, so 9 pt is small.
    const shorts = Array.from({ length: 10 }, (_, i) => para('Item', { bottom: 300 + i * 12, h: 9 }))
    const pages = [page(1, [...body(400), ...shorts, para('* A footnote with an asterisk.', { bottom: 100, h: 9 })])]
    const { kinds, footnoteMarks } = classifyBlocks(pages)
    expect(kinds[0]!.at(-1)).toBe('footnote')
    expect([...footnoteMarks.get(1)!]).toEqual(['*'])
  })

  it('a raised first range (sup) or an ordinal list marker gives the mark', () => {
    const range = (start: number, end: number, sup?: true): PdfItemRange => ({ itemIndex: 0, start, end, ...(sup ? { sup } : {}) })
    const supNote = note('aSee the appendix.', 110, { ranges: [range(0, 1, true), range(1, 18)] })
    const listNote = note('b) Smith, J. Title.', 96, { marker: { end: 2, kind: 'ordinal' } })
    const pages = [page(1, [...body(), supNote, listNote])]
    const { kinds, footnoteMarks } = classifyBlocks(pages)
    expect(kinds[0]!.slice(-2)).toEqual(['footnote', 'footnote'])
    expect([...footnoteMarks.get(1)!].sort()).toEqual(['a', 'b'])
  })

  it('a number longer than 3 digits or a decimal is not a mark', () => {
    for (const t of ['2009 sales fell sharply.', '12.5% of the total.']) {
      expect(kindsOf([page(1, [...body(), note(t, 100)])])[0]!.at(-1), t).toBeNull()
    }
  })

  it('header/footer wins over footnote', () => {
    const pages = [page(1, [...body(), note('3', 30)])] // small, marked, in the bottom band: a page number
    expect(kindsOf(pages)[0]!.at(-1)).toBe('footer')
    expect(classifyBlocks(pages).footnoteMarks.get(1)).toBeUndefined()
  })
})

describe('tables and formulas (experimental)', () => {
  it('looksLikeTable', () => {
    expect(looksLikeTable('2019 2020 2021 12.5 13.1 14.0')).toBe(true)
    expect(looksLikeTable('In 2019 sales were 12.5 million and in 2020 13.1 million.')).toBe(false)
    expect(looksLikeTable('Revenue $1,200 (3.5) 4% -2 +7')).toBe(true) // 5 of 6 numeric-like
    expect(looksLikeTable('1 2 3')).toBe(false) // fewer than 4 tokens
    expect(looksLikeTable('1 2 3 a b')).toBe(true) // 3 of 5 = 60%
    expect(looksLikeTable('1 2 a b')).toBe(false) // 2 of 4 = 50%
    expect(looksLikeTable('Acknowledgments . . . . . . . . . . 7')).toBe(false) // dot leaders are not numbers
    expect(looksLikeTable('... ... , , 1')).toBe(false)
    expect(looksLikeTable('1 2 3 4 5 6 7 the cat sat down')).toBe(false) // 7 of 11 numeric but a 4-word run
    expect(looksLikeTable('1 2 3 4 5 6 7 the cat sat 8')).toBe(true) // only a 3-word run
  })

  it('looksLikeFormula', () => {
    expect(looksLikeFormula('f = v / λ')).toBe(true)
    expect(looksLikeFormula('The value of x = 3 is used in the next step of this proof.')).toBe(false) // 6 of 15 = 40%
    expect(looksLikeFormula('Σ x ≤ ∑ y over all items')).toBe(true) // 2 of 8 long words
    expect(looksLikeFormula('a plain sentence without symbols')).toBe(false)
    expect(looksLikeFormula('The total ∑ of each term')).toBe(false) // 3 of 6 long words
  })

  it('classifies tables and formulas; header/footer and footnote come first', () => {
    const pages = doc(3, (n) => ({
      head: [para('2019 2020 2021 12.5 13.1 14.0', { bottom: 700 }), para('f = v / λ', { bottom: 690 })],
      tail: [para('12 13 14 15', { bottom: 100, h: 8 }), para(`1 2 3 ${n}`, { bottom: 40, h: 9 })],
    }))
    for (const k of kindsOf(pages)) {
      expect(k.slice(0, 2)).toEqual(['table', 'formula'])
      expect(k.slice(-2)).toEqual(['footnote', 'footer']) // a small marked table row; a repeated table-like footer
    }
  })
})

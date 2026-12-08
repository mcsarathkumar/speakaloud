import { describe, expect, it } from 'vitest'
import { withoutPageFurniture } from '../../../../src/formats/pdf/page-furniture'
import { groupIntoParagraphs, type PdfTextItem } from '../../../../src/formats/pdf/pdf-text'

/** One text run at baseline `y` of a US Letter page (0 0 612 792). */
const run = (str: string, y: number, size = 12, x = 72): PdfTextItem => ({
  str,
  transform: [size, 0, 0, size, x, y],
  width: str.length * size * 0.5,
  height: size,
})
const VIEW = [0, 0, 612, 792]

/** The text left after skipping, of a document with the given runs per page. */
function kept(pages: PdfTextItem[][]): string[] {
  const paragraphs = pages.flatMap((items, i) => groupIntoParagraphs(i + 1, items))
  return withoutPageFurniture(paragraphs, () => VIEW).map((p) => p.text)
}
const body = (n: number): PdfTextItem => run(`Body of page ${n} goes here.`, 400)

describe('withoutPageFurniture', () => {
  it.each(['3', '- 3 -', 'iv', 'XII', 'Page 3', 'Page 3 of 10', '3 / 10'])('drops the page number "%s" at the foot', (n) => {
    expect(kept([[body(1), run(n, 40, 10)]])).toEqual(['Body of page 1 goes here.'])
  })

  it('drops a running header repeated on three pages, whatever its numbers', () => {
    const page = (n: number) => [run(`Annual report 2026, section ${n}`, 760, 9), body(n)]
    expect(kept([page(1), page(2), page(3)])).toEqual([1, 2, 3].map((n) => `Body of page ${n} goes here.`))
  })

  it('keeps a top line seen on only two pages', () => {
    const page = (n: number) => [run('Study notes', 760, 9), body(n)]
    expect(kept([page(1), page(2)])).toHaveLength(4)
  })

  it('keeps numbers and repeated lines away from the page edges', () => {
    const page = (n: number) => [run('Yes', 600), body(n), run(String(n), 200)]
    const left = kept([page(1), page(2), page(3)]).join(' ')
    expect(left.match(/Yes/g)).toHaveLength(3)
    for (const n of [1, 2, 3]) expect(left).toContain(`goes here. ${n}`)
  })

  it('keeps headings, larger than the text, that repeat at the top of pages', () => {
    const page = (n: number) => [run(`Question ${n}`, 750, 18), body(n), run('and more of it.', 386)]
    expect(kept([page(1), page(2), page(3)]).filter((t) => t.startsWith('Question'))).toHaveLength(3)
  })

  it('keeps other single lines at the foot', () => {
    expect(kept([[body(1), run('Signed by the treasurer.', 40)]])).toHaveLength(2)
  })

  it('keeps everything when nothing else would be left', () => {
    expect(kept([[run('1', 40)], [run('2', 40)]])).toEqual(['1', '2'])
  })
})

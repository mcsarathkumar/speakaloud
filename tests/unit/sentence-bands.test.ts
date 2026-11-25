// Sentence bands: the hover tint and the reading band as one padded box per text line, drawn under the text layer.
import { beforeEach, describe, expect, it } from 'vitest'
import { BAND_PAD_X, BAND_PAD_Y, lineBoxes, setBand, type Box } from '../../src/pdf/sentence-bands'

const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom })

describe('lineBoxes', () => {
  it('joins the runs of one line into one padded box', () => {
    expect(lineBoxes([box(10, 100, 50, 115), box(52, 101, 120, 115)], 4, 3)).toEqual([box(6, 97, 124, 118)])
  })

  it('keeps lines apart, sorted top to bottom, and meets halfway when the padding would overlap', () => {
    // Lines 100-115 and 119-134: padding 3 would overlap (118 > 116), so they meet at 117.
    const out = lineBoxes([box(10, 119, 80, 134), box(10, 100, 120, 115)], 4, 3)
    expect(out).toEqual([box(6, 97, 124, 117), box(6, 117, 84, 137)])
  })

  it('leaves distant lines with their full padding', () => {
    expect(lineBoxes([box(0, 0, 10, 10), box(0, 40, 10, 50)], 2, 2)).toEqual([box(-2, -2, 12, 12), box(-2, 38, 12, 52)])
  })

  it('ignores empty boxes (whitespace runs) and defaults the padding', () => {
    expect(lineBoxes([box(5, 5, 5, 20), box(0, 0, 10, 10)])).toEqual([box(-BAND_PAD_X, -BAND_PAD_Y, 10 + BAND_PAD_X, 10 + BAND_PAD_Y)])
    expect(lineBoxes([])).toEqual([])
  })

  it('treats a small superscript on the line as part of it', () => {
    expect(lineBoxes([box(0, 100, 50, 116), box(50, 98, 56, 106)], 0, 0)).toEqual([box(0, 98, 56, 116)])
  })
})

/** A page with a text layer; each span gets a fixed client rect (jsdom does no layout). */
function page(n: number, rects: Box[]): { el: HTMLElement; spans: HTMLElement[] } {
  const el = document.createElement('div')
  el.className = 'os-page'
  el.dataset.page = String(n)
  el.getBoundingClientRect = () => ({ left: 100, top: 1000 * n, right: 700, bottom: 1000 * n + 800, width: 600, height: 800, x: 100, y: 1000 * n, toJSON() {} }) as DOMRect
  el.append(document.createElement('canvas'))
  const layer = document.createElement('div')
  layer.className = 'textLayer'
  const spans = rects.map((r) => {
    const s = document.createElement('span')
    s.getBoundingClientRect = () => ({ ...r, width: r.right - r.left, height: r.bottom - r.top, x: r.left, y: r.top, toJSON() {} }) as DOMRect
    layer.append(s)
    return s
  })
  el.append(layer)
  root.append(el)
  return { el, spans }
}
const bands = (el: HTMLElement, kind: string) =>
  [...el.querySelectorAll<HTMLElement>(`.os-bands--${kind} .os-band`)].map((b) => [b.style.left, b.style.top, b.style.width, b.style.height])

let root: HTMLElement
beforeEach(() => {
  document.body.innerHTML = '<div id="pages"></div>'
  root = document.getElementById('pages')!
})

describe('setBand', () => {
  it('draws one box per line in page coordinates, between the canvas and the text layer, hidden from AT and pointers', () => {
    const p = page(1, [box(120, 1100, 200, 1115), box(202, 1100, 300, 1115), box(120, 1140, 180, 1155)])
    setBand(root, 'reading', p.spans)
    expect(bands(p.el, 'reading')).toEqual([
      ['16px', '97px', '188px', '21px'],
      ['16px', '137px', '68px', '21px'],
    ])
    const layer = p.el.querySelector<HTMLElement>('.os-bands--reading')!
    expect(layer.getAttribute('aria-hidden')).toBe('true')
    expect(layer.previousElementSibling?.tagName).toBe('CANVAS')
    expect(layer.nextElementSibling?.classList.contains('textLayer')).toBe(true)
  })

  it('splits a sentence across pages and clears with an empty list', () => {
    const a = page(1, [box(120, 1700, 200, 1715)])
    const b = page(2, [box(120, 2100, 200, 2115)])
    setBand(root, 'hover', [...a.spans, ...b.spans])
    expect(bands(a.el, 'hover')).toHaveLength(1)
    expect(bands(b.el, 'hover')).toHaveLength(1)
    setBand(root, 'hover', [])
    expect(root.querySelectorAll('.os-band')).toHaveLength(0)
  })

  it('replaces the previous boxes of the same kind only', () => {
    const p = page(1, [box(120, 1100, 200, 1115), box(120, 1300, 200, 1315)])
    setBand(root, 'reading', [p.spans[0]!])
    setBand(root, 'hover', [p.spans[1]!])
    setBand(root, 'hover', [p.spans[1]!])
    expect(bands(p.el, 'reading')).toHaveLength(1)
    expect(bands(p.el, 'hover')).toHaveLength(1)
  })

  it('lets the reading band win: no hover box on spans being read, and the reading layer sits above the hover layer', () => {
    const p = page(1, [box(120, 1100, 200, 1115), box(120, 1300, 200, 1315)])
    setBand(root, 'hover', p.spans)
    expect(bands(p.el, 'hover')).toHaveLength(2)
    setBand(root, 'reading', [p.spans[0]!])
    expect(bands(p.el, 'hover')).toEqual([['16px', '297px', '88px', '21px']])
    setBand(root, 'reading', [])
    expect(bands(p.el, 'hover')).toHaveLength(2) // the hover comes back once the sentence is no longer read
    setBand(root, 'reading', [p.spans[1]!])
    const layers = [...p.el.querySelectorAll('.os-bands')].map((l) => l.className)
    expect(layers).toEqual(['os-bands os-bands--hover', 'os-bands os-bands--reading'])
  })

  it('skips spans that are not inside a page', () => {
    const stray = document.createElement('span')
    root.append(stray)
    setBand(root, 'hover', [stray])
    expect(root.querySelectorAll('.os-band')).toHaveLength(0)
  })
})

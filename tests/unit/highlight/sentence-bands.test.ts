// Sentence bands: the hover tint and the reading band as one padded box per text line, drawn under the text layer.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BAND_PAD_X, BAND_PAD_Y, lineBoxes, partRects, setBand, type BandPart, type Box } from '../../../src/highlight/sentence-bands'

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

  it('a partial-span box (a sentence starting mid-line) keeps its own left edge, and a superscript stays on its line', () => {
    // "... ends. | Next sentence 26" + "th" (superscript) + " of May": only the part after the bar is the sentence.
    expect(lineBoxes([box(180, 100, 300, 116), box(300, 97, 310, 107), box(310, 100, 360, 116)], 4, 3)).toEqual([box(176, 94, 364, 119)])
  })

  it('treats a small superscript on the line as part of it', () => {
    expect(lineBoxes([box(0, 100, 50, 116), box(50, 98, 56, 106)], 0, 0)).toEqual([box(0, 98, 56, 116)])
  })
})

/** A page with a text layer; each span gets a fixed client rect (jsdom does no layout) and the text `text`. */
function page(n: number, rects: Box[], text = 'abcdefghij'): { el: HTMLElement; spans: HTMLElement[] } {
  const el = document.createElement('div')
  el.className = 'os-page'
  el.dataset.page = String(n)
  el.getBoundingClientRect = () => ({ left: 100, top: 1000 * n, right: 700, bottom: 1000 * n + 800, width: 600, height: 800, x: 100, y: 1000 * n, toJSON() {} }) as DOMRect
  el.append(document.createElement('canvas'))
  const layer = document.createElement('div')
  layer.className = 'textLayer'
  const spans = rects.map((r) => {
    const s = document.createElement('span')
    s.textContent = text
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

/** Whole spans as band parts. */
const whole = (spans: HTMLElement[]): BandPart[] => spans.map((el) => ({ el }))

let root: HTMLElement
/** jsdom has no Range layout: tests install getClientRects and this puts the original (none) back. */
const proto = Range.prototype as { getClientRects?: () => DOMRectList }
const originalRects = proto.getClientRects
const setRangeRects = (fn: (this: Range) => DOMRectList) => { proto.getClientRects = fn }
afterEach(() => {
  if (originalRects) proto.getClientRects = originalRects
  else delete proto.getClientRects
})
beforeEach(() => {
  document.body.innerHTML = '<div id="pages"></div>'
  root = document.getElementById('pages')!
})

describe('setBand', () => {
  it('draws one box per line in page coordinates, between the canvas and the text layer, hidden from AT and pointers', () => {
    const p = page(1, [box(120, 1100, 200, 1115), box(202, 1100, 300, 1115), box(120, 1140, 180, 1155)])
    setBand(root, 'reading', whole(p.spans))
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
    setBand(root, 'hover', whole([...a.spans, ...b.spans]))
    expect(bands(a.el, 'hover')).toHaveLength(1)
    expect(bands(b.el, 'hover')).toHaveLength(1)
    setBand(root, 'hover', [])
    expect(root.querySelectorAll('.os-band')).toHaveLength(0)
  })

  it('replaces the previous boxes of the same kind only', () => {
    const p = page(1, [box(120, 1100, 200, 1115), box(120, 1300, 200, 1315)])
    setBand(root, 'reading', whole([p.spans[0]!]), 0)
    setBand(root, 'hover', whole([p.spans[1]!]), 1)
    setBand(root, 'hover', whole([p.spans[1]!]), 1)
    expect(bands(p.el, 'reading')).toHaveLength(1)
    expect(bands(p.el, 'hover')).toHaveLength(1)
  })

  it('lets the reading band win: no hover box while the hovered sentence is the one being read', () => {
    const p = page(1, [box(120, 1100, 200, 1115), box(120, 1300, 200, 1315)])
    setBand(root, 'hover', whole(p.spans), 4)
    expect(bands(p.el, 'hover')).toHaveLength(2)
    setBand(root, 'reading', whole(p.spans), 4)
    expect(bands(p.el, 'hover')).toEqual([])
    setBand(root, 'reading', [])
    expect(bands(p.el, 'hover')).toHaveLength(2) // the hover comes back once the sentence is no longer read
    setBand(root, 'reading', whole([p.spans[1]!]), 5) // another sentence: both show
    expect(bands(p.el, 'hover')).toHaveLength(2)
    expect(bands(p.el, 'reading')).toHaveLength(1)
    const layers = [...p.el.querySelectorAll('.os-bands')].map((l) => l.className)
    expect(layers).toEqual(['os-bands os-bands--hover', 'os-bands os-bands--reading'])
  })

  it('puts the word layer above the reading band and below the text layer', () => {
    const p = page(1, [box(120, 1100, 200, 1115), box(120, 1300, 200, 1315)])
    setBand(root, 'word', whole([p.spans[0]!]), 0)
    setBand(root, 'reading', whole(p.spans), 0)
    setBand(root, 'hover', whole([p.spans[1]!]), 1)
    expect([...p.el.children].map((c) => c.className || c.tagName)).toEqual([
      'CANVAS', 'os-bands os-bands--hover', 'os-bands os-bands--reading', 'os-bands os-bands--word', 'textLayer',
    ])
    expect(bands(p.el, 'word')).toHaveLength(1)
  })

  it('redraws only the word layer for a word (the reading band keeps its nodes)', () => {
    const p = page(1, [box(120, 1100, 200, 1115), box(120, 1300, 200, 1315)])
    setBand(root, 'reading', whole(p.spans), 0)
    const before = [...p.el.querySelectorAll('.os-bands--reading .os-band')]
    setBand(root, 'word', whole([p.spans[0]!]), 0)
    setBand(root, 'word', whole([p.spans[1]!]), 0)
    const after = [...p.el.querySelectorAll('.os-bands--reading .os-band')]
    expect(after).toHaveLength(2)
    after.forEach((el, i) => expect(el).toBe(before[i])) // the same nodes, not equal copies
    expect(bands(p.el, 'word')).toEqual([['18px', '299px', '84px', '17px']]) // a tighter box (2 px, 1 px) inside the band
    setBand(root, 'word', [])
    expect(bands(p.el, 'word')).toEqual([])
    expect(bands(p.el, 'reading')).toHaveLength(2)
  })

  it('skips spans that are not inside a page', () => {
    const stray = document.createElement('span')
    root.append(stray)
    setBand(root, 'hover', [{ el: stray }])
    expect(root.querySelectorAll('.os-band')).toHaveLength(0)
  })
})

describe('partRects: a part of a span from a DOM Range', () => {
  /** Stubs Range so getClientRects returns one box per call, from the offsets it was given (10 px per character). */
  function stubRange(): { calls: [number, number][] } {
    const calls: [number, number][] = []
    setRangeRects(function (this: Range) {
      calls.push([this.startOffset, this.endOffset])
      const r = { left: 100 + 10 * this.startOffset, right: 100 + 10 * this.endOffset, top: 1100, bottom: 1115 }
      return [{ ...r, width: r.right - r.left, height: 15, x: r.left, y: r.top, toJSON() {} }] as unknown as DOMRectList
    })
    return { calls }
  }

  it('measures exactly the characters [from, to) of the span text node', () => {
    const { calls } = stubRange()
    const p = page(1, [box(100, 1100, 200, 1115)])
    expect(partRects({ el: p.spans[0]!, from: 3, to: 7 })).toEqual([box(130, 1100, 170, 1115)])
    expect(calls).toEqual([[3, 7]])
  })

  it('falls back to the whole span when the offsets are out of range, empty, or there is no text node', () => {
    const { calls } = stubRange()
    const p = page(1, [box(100, 1100, 200, 1115)])
    const span = p.spans[0]! // text 'abcdefghij' (10 characters)
    expect(partRects({ el: span, from: 3, to: 11 })).toEqual([box(100, 1100, 200, 1115)])
    expect(partRects({ el: span, from: -1, to: 2 })).toEqual([box(100, 1100, 200, 1115)])
    expect(partRects({ el: span, from: 5, to: 5 })).toEqual([box(100, 1100, 200, 1115)])
    expect(partRects({ el: span })).toEqual([box(100, 1100, 200, 1115)])
    span.replaceChildren()
    expect(partRects({ el: span, from: 0, to: 2 })).toEqual([box(100, 1100, 200, 1115)])
    expect(calls).toEqual([])
  })

  it('falls back to the whole span when the Range has no rects (no layout)', () => {
    setRangeRects(() => [] as unknown as DOMRectList)
    const p = page(1, [box(100, 1100, 200, 1115)])
    expect(partRects({ el: p.spans[0]!, from: 1, to: 2 })).toEqual([box(100, 1100, 200, 1115)])
  })

  it('setBand draws a band that starts and ends mid-line (two sentences sharing a line)', () => {
    stubRange()
    // One line, two spans: 'abcdefghij' at 100-200 and again at 210-310 (the stub measures from x = 100).
    const p = page(1, [box(100, 1100, 200, 1115), box(210, 1100, 310, 1115)])
    setBand(root, 'reading', [{ el: p.spans[0]!, from: 6, to: 10 }], 1)
    // Text 160-200, padded by 4/3, in page coordinates (page left 100, top 1000).
    expect(bands(p.el, 'reading')).toEqual([['56px', '97px', '48px', '21px']])
    setBand(root, 'hover', [{ el: p.spans[0]!, from: 0, to: 5 }], 0)
    expect(bands(p.el, 'hover')).toEqual([['-4px', '97px', '58px', '21px']])
  })
})

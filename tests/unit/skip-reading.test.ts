import { describe, expect, it, vi } from 'vitest'
import { ALL_SKIPPED_NOTICE, SkipReading, type SkipReadingDeps } from '../../src/pdf/skip-reading'
import { pageText } from '../../src/pdf/build-reading'
import { groupIntoParagraphs, type PdfTextItem } from '../../src/pdf/pdf-text'
import { classifyBlocks, type PdfPageText } from '../../src/pdf/skip-blocks'
import { DEFAULT_SKIP } from '../../src/shared/settings'

const item = (str: string, x: number, y: number, h = 12, width = str.length * h * 0.5): PdfTextItem => ({ str, transform: [h, 0, 0, h, x, y], width, height: h })
const HEADER = 'Chapter 3 Options and Futures'
/** Three pages with a running header and a page number; `body(n)` gives page n's body lines (none: furniture only). */
const doc = (body: (n: number) => string[]): PdfPageText[] =>
  [1, 2, 3].map((n) => pageText(n, [0, 0, 612, 792], groupIntoParagraphs(n, [
    item(HEADER, 72, 760, 9),
    ...body(n).map((l, i) => item(l, 72, 700 - 14 * i)),
    item(String(n), 300, 40, 10),
  ])))
const withBody = () => doc((n) => [`Page ${n} body starts here.`, 'Its lines run on', 'for a while', 'and stop.'])
const furnitureOnly = () => doc(() => [])

function deps(over: Pick<Partial<SkipReadingDeps>, 'notice' | 'classify'> = {}) {
  const d = { show: vi.fn(), setSpans: vi.fn(), clearBand: vi.fn(), notice: over.notice ?? null, classify: over.classify }
  return d satisfies SkipReadingDeps
}

describe('SkipReading', () => {
  it('classifies once per document: never again when a category is switched', () => {
    const classify = vi.fn(classifyBlocks)
    const r = new SkipReading(withBody(), deps({ classify }))
    r.start(DEFAULT_SKIP)
    r.update({ ...DEFAULT_SKIP, headers: false })
    r.update({ ...DEFAULT_SKIP, headers: false, footers: false })
    r.update(DEFAULT_SKIP)
    expect(classify).toHaveBeenCalledTimes(1)
  })

  it('start shows the items with the base notice and sets the spans', () => {
    const d = deps({ notice: { kind: 'partial', message: 'Only some pages.' } })
    const r = new SkipReading(withBody(), d)
    expect(r.start(DEFAULT_SKIP)).toBe(true)
    const patch = d.show.mock.calls[0]![0]
    expect(patch.items.map((i: { text: string }) => i.text)[0]).toBe('Page 1 body starts here.')
    expect(patch.notice).toEqual({ kind: 'partial', message: 'Only some pages.' })
    expect(d.setSpans).toHaveBeenCalledWith(r.spans)
    expect(r.spans).toHaveLength(patch.items.length)
  })

  it('a PDF with no text at all: start returns false and shows nothing (the caller shows the no-text notice)', () => {
    const d = deps()
    const r = new SkipReading([1, 2].map((n) => pageText(n, [0, 0, 612, 792], [])), d)
    expect(r.start(DEFAULT_SKIP)).toBe(false)
    expect(d.show).not.toHaveBeenCalled()
  })

  it('everything skipped at load: the Auto-Skip notice (not "no text"), no items', () => {
    const d = deps()
    const r = new SkipReading(furnitureOnly(), d)
    expect(r.start(DEFAULT_SKIP)).toBe(true)
    expect(d.show).toHaveBeenCalledWith({ items: null, notice: ALL_SKIPPED_NOTICE })
    expect(ALL_SKIPPED_NOTICE.message).toBe('Everything here is skipped by Auto-Skip Content.')
  })

  it('then switching categories off brings the items back without a reload, clearing the notice and any local state', () => {
    const d = deps()
    const r = new SkipReading(furnitureOnly(), d)
    r.start(DEFAULT_SKIP)
    d.show.mockClear()
    r.update({ ...DEFAULT_SKIP, headers: false })
    const patch = d.show.mock.calls[0]![0]
    expect(patch.items.map((i: { text: string }) => i.text)).toEqual([HEADER, HEADER, HEADER])
    expect(patch.notice).toBeNull()
    expect(patch.localState).toBeNull()
    expect(typeof patch.mapIndex).toBe('function')
  })

  it('a rebuild mid-session that leaves nothing shows the Auto-Skip notice with empty items (the shell stops the read)', () => {
    const d = deps()
    const r = new SkipReading(furnitureOnly(), d)
    r.start({ ...DEFAULT_SKIP, headers: false, footers: false })
    d.show.mockClear()
    r.update(DEFAULT_SKIP)
    expect(d.show).toHaveBeenCalledTimes(1)
    const patch = d.show.mock.calls[0]![0]
    expect(patch.items).toEqual([])
    expect(patch.notice).toBe(ALL_SKIPPED_NOTICE)
    expect(d.clearBand).toHaveBeenCalled()
  })

  it('a rebuild maps the old index through the cached paragraph order', () => {
    const d = deps()
    const r = new SkipReading(withBody(), d)
    r.start(DEFAULT_SKIP)
    const old = d.show.mock.calls[0]![0].items.map((i: { text: string }) => i.text)
    r.update({ ...DEFAULT_SKIP, headers: false })
    const patch = d.show.mock.calls[1]![0]
    const now = patch.items.map((i: { text: string }) => i.text)
    old.forEach((t: string, i: number) => expect(now[patch.mapIndex(i)]).toBe(t))
    expect(d.setSpans).toHaveBeenLastCalledWith(r.spans)
    expect(d.clearBand).toHaveBeenCalledTimes(1)
  })

  it('the same skip again (another setting changed) does nothing', () => {
    const d = deps()
    const r = new SkipReading(withBody(), d)
    r.start(DEFAULT_SKIP)
    r.update({ ...DEFAULT_SKIP })
    expect(d.show).toHaveBeenCalledTimes(1)
    expect(d.clearBand).not.toHaveBeenCalled()
  })

  it('a switch before start shows nothing then, and start builds with it (it is not lost)', () => {
    const d = deps()
    const r = new SkipReading(withBody(), d)
    r.update({ ...DEFAULT_SKIP, headers: false })
    expect(d.show).not.toHaveBeenCalled()
    r.start(DEFAULT_SKIP) // the settings as loaded before that switch
    expect(d.show.mock.calls[0]![0].items[0].text).toContain(HEADER)
    r.update({ ...DEFAULT_SKIP, headers: false }) // the same again: no rebuild
    expect(d.show).toHaveBeenCalledTimes(1)
  })

  it('a PDF with no text: a later skip change leaves what is shown untouched (no Auto-Skip notice)', () => {
    const d = deps()
    const r = new SkipReading([1, 2].map((n) => pageText(n, [0, 0, 612, 792], [])), d)
    expect(r.start(DEFAULT_SKIP)).toBe(false)
    r.update({ ...DEFAULT_SKIP, headers: false })
    r.update({ ...DEFAULT_SKIP, tables: true })
    expect(d.show).not.toHaveBeenCalled()
    expect(d.clearBand).not.toHaveBeenCalled()
    expect(d.setSpans).toHaveBeenCalledTimes(1) // the start build only
  })
})

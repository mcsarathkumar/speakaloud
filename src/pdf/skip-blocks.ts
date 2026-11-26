// Auto-Skip block classification: which paragraphs of a PDF are page furniture (headers, footers), footnotes, tables
// or formulas. Pure: no DOM, no PDF.js. Input is the paragraphs of every page (pdf-text.ts, with `box`) and each
// page's height; output is one kind (or null: body text) per paragraph. Precedence: header/footer > footnote > table >
// formula. All geometry is in PDF units with y up, measured from the page's bottom edge.
//
// Heuristics and their limits:
// - Margin bands: the top band is the top max(8% of the page height, 36 pt), the bottom band the bottom one. A paragraph
//   is in a band only when its whole box is. A band paragraph is a header (top) or footer (bottom) when it is a page
//   number (isPageNumber) or when it repeats: the same text, with every run of digits read as "#" and whitespace
//   collapsed, in the same band at a height within 2% of the page height (x ignored, so odd/even pages with mirrored
//   headers count), on at least 3 pages, or on at least half of the pages (and at least 2) of a document with fewer
//   than 6 pages. Limits: a header that changes on every page (a section title per page) and is not a page number is
//   read; furniture set lower than the band (a deep top margin) is read; a page whose boxes are not measured from the
//   page's bottom edge (a MediaBox with a non-zero origin) has its bands misplaced; a body paragraph inside the band
//   that is only a Roman-numeral word ("mix", "civil") or a small number is taken for a page number; a one-word body
//   line that recurs at the same height on 3 pages inside the band is taken for furniture.
// - Footnotes: a paragraph is a footnote when its box height is under 0.85x the page's body height (the
//   character-weighted median height of its paragraphs outside the bands), its top is in the lower 40% of the page,
//   every later paragraph on the page (reading order) is small too or header/footer, and its text starts with a mark: 1
//   to 3 digits not followed by another digit or a decimal part ("2009", "12.5" are not marks), or one of * † ‡ § ¶;
//   a raised first range (`sup`) or an ordinal list marker also gives the mark. A small unmarked paragraph right after
//   a footnote, in the same zone, continues it. footnoteMarks holds each page's marks (for dropping the matching
//   references in the text: skip-text.ts). Limits: on a two-column page, footnotes at the bottom of the left column
//   are followed by the right column's body text and are read; a footnote zone higher than 40% of the page is read;
//   a small numbered list, caption or table at the very bottom of a page can be taken for footnotes; a page with no
//   body text outside the bands has no footnotes.
// - Tables (experimental): looksLikeTable: at least 4 tokens, at least 60% of them numeric-like ("12.5", "(3.4)",
//   "$1,200", "-4%"), and no run of 4 consecutive alphabetic words. Only a paragraph made mostly of numbers is caught;
//   text cells, and table rows that pdf-text.ts merged into prose paragraphs, are read.
// - Formulas (experimental): looksLikeFormula: contains "=" or a math symbol (∑∫√≤≥≈≠±×÷∂∞λπσμΔ) and fewer than 40%
//   of its tokens are alphabetic words of 4 letters or more. A formula inside a prose paragraph is read; a short prose
//   line with "=" ("x = 3 here") is skipped.

import type { ParaBox, PdfParagraph } from './pdf-text'

export type BlockKind = 'header' | 'footer' | 'footnote' | 'table' | 'formula'
/** One page's paragraphs (reading order) and its height (page.view[3] - page.view[1]). */
export interface PdfPageText { page: number; height: number; paras: PdfParagraph[] }
/** kinds[pageIdx][paraIdx]: the kind of each paragraph (null: body text). footnoteMarks: page number -> marks. */
export interface Blocks { kinds: (BlockKind | null)[][]; footnoteMarks: Map<number, Set<string>> }

const BAND = 0.08 // of the page height
const BAND_MIN = 36 // pt
const REPEAT_Y = 0.02 // of the page height
const REPEAT_PAGES = 3
const SHORT_DOC = 6 // pages: below this, half of the pages is enough
const SMALL = 0.85 // of the body height
const FOOT_ZONE = 0.4 // of the page height, from the bottom

const PAGE_NUMBER = /^(page\s*)?(\d{1,4}|[ivxlcdm]{1,7})(\s*(of|\/)\s*\d{1,4})?$|^[-–]\s*\d{1,4}\s*[-–]$/i
const MARK = /^(\d{1,3}|[*†‡§¶])(?!\d|[.,]\d)/
const NUMERIC = /^[-+(]?[$€£]?[\d.,]+%?\)?$/
const WORD = /^\p{L}+$/u
const MATH = /[=∑∫√≤≥≈≠±×÷∂∞λπσμΔ]/

export function isPageNumber(text: string): boolean {
  return PAGE_NUMBER.test(text.trim())
}

const tokens = (text: string) => text.split(/\s+/).filter((t) => t !== '')
/** A token without its surrounding punctuation ("(sales," -> "sales"). */
const bare = (t: string) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')

/** Experimental: a row of numbers (see the header). */
export function looksLikeTable(text: string): boolean {
  const ts = tokens(text)
  if (ts.length < 4) return false
  if (ts.filter((t) => NUMERIC.test(t)).length < 0.6 * ts.length) return false
  let run = 0
  for (const t of ts) {
    run = WORD.test(bare(t)) ? run + 1 : 0
    if (run >= 4) return false
  }
  return true
}

/** Experimental: an equation rather than prose (see the header). */
export function looksLikeFormula(text: string): boolean {
  if (!MATH.test(text)) return false
  const ts = tokens(text)
  const long = ts.filter((t) => {
    const b = bare(t)
    return b.length >= 4 && WORD.test(b)
  }).length
  return long < 0.4 * ts.length
}

type Band = 'top' | 'bottom' | null

function bandOf(box: ParaBox | undefined, height: number): Band {
  if (!box) return null
  const band = Math.max(BAND * height, BAND_MIN)
  if (box.bottom >= height - band) return 'top'
  if (box.top <= band) return 'bottom'
  return null
}

const repeatKey = (text: string) => text.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()

interface Candidate { page: number; band: Band; key: string; y: number } // y: box.bottom / page height

/** For each band paragraph, whether its text recurs in its band at the same height on enough pages. */
function recurring(cands: Candidate[], pageCount: number): Set<Candidate> {
  const groups = new Map<string, Candidate[]>()
  for (const c of cands) {
    const k = `${c.band} ${c.key}`
    const g = groups.get(k)
    if (g) g.push(c)
    else groups.set(k, [c])
  }
  const out = new Set<Candidate>()
  for (const group of groups.values()) {
    for (const c of group) {
      const pages = new Set(group.filter((o) => Math.abs(o.y - c.y) <= REPEAT_Y).map((o) => o.page))
      const n = pages.size
      if (n >= REPEAT_PAGES || (n >= 2 && pageCount < SHORT_DOC && n >= pageCount / 2)) out.add(c)
    }
  }
  return out
}

/** Character-weighted median of the box heights of a page's paragraphs outside the bands. */
function bodyHeight(paras: PdfParagraph[], bands: Band[]): number | null {
  const hs = paras
    .map((p, i) => ({ h: p.box?.h, n: p.text.length, band: bands[i] }))
    .filter((x): x is { h: number; n: number; band: null } => x.h !== undefined && x.band === null && x.n > 0)
    .sort((a, b) => a.h - b.h)
  const total = hs.reduce((s, x) => s + x.n, 0)
  let acc = 0
  for (const x of hs) {
    acc += x.n
    if (acc >= total / 2) return x.h
  }
  return null
}

/** The footnote mark a paragraph starts with, or null. */
function footnoteMark(p: PdfParagraph): string | null {
  const first = p.ranges?.[0]
  if (first?.sup) {
    const m = p.text.slice(first.start, first.end).trim()
    if (m) return m
  }
  if (p.marker?.kind === 'ordinal') {
    const m = p.text.slice(0, p.marker.end).replace(/[().]/g, '')
    if (m) return m
  }
  return MARK.exec(p.text)?.[1] ?? null
}

/** Footnotes of one page: marks found, kinds set in place (furniture already set). */
function footnotes(pg: PdfPageText, kinds: (BlockKind | null)[], bands: Band[]): Set<string> {
  const marks = new Set<string>()
  const bodyH = bodyHeight(pg.paras, bands)
  if (bodyH === null) return marks
  const small = pg.paras.map((p) => p.box !== undefined && p.box.h < SMALL * bodyH)
  // tail[i]: every paragraph after i is small or furniture.
  const tail: boolean[] = []
  let ok = true
  for (let i = pg.paras.length - 1; i >= 0; i--) {
    tail[i] = ok
    ok = ok && (small[i]! || kinds[i] === 'header' || kinds[i] === 'footer')
  }
  let prevNote = false
  pg.paras.forEach((p, i) => {
    if (kinds[i]) return // header/footer: neither starts nor ends a footnote run
    const zone = p.box !== undefined && p.box.top < FOOT_ZONE * pg.height
    if (!(small[i] && zone && tail[i])) {
      prevNote = false
      return
    }
    const mark = footnoteMark(p)
    if (mark !== null) marks.add(mark)
    prevNote = mark !== null || prevNote
    if (prevNote) kinds[i] = 'footnote'
  })
  return marks
}

export function classifyBlocks(pages: PdfPageText[]): Blocks {
  const bands = pages.map((pg) => pg.paras.map((p) => bandOf(p.box, pg.height)))
  const cands: Candidate[][] = pages.map((pg, i) =>
    pg.paras.map((p, j) => ({ page: i, band: bands[i]![j]!, key: repeatKey(p.text), y: (p.box?.bottom ?? 0) / pg.height })),
  )
  const repeats = recurring(cands.flat().filter((c) => c.band !== null), pages.length)

  const footnoteMarks = new Map<number, Set<string>>()
  const kinds = pages.map((pg, i) => {
    const ks: (BlockKind | null)[] = pg.paras.map((p, j) => {
      const band = bands[i]![j]!
      if (band && (isPageNumber(p.text) || repeats.has(cands[i]![j]!))) return band === 'top' ? 'header' : 'footer'
      return null
    })
    const marks = footnotes(pg, ks, bands[i]!)
    if (marks.size) footnoteMarks.set(pg.page, marks)
    pg.paras.forEach((p, j) => {
      if (ks[j]) return
      if (looksLikeTable(p.text)) ks[j] = 'table'
      else if (looksLikeFormula(p.text)) ks[j] = 'formula'
    })
    return ks
  })
  return { kinds, footnoteMarks }
}

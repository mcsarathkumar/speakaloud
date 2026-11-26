// Auto-Skip block classification: which paragraphs of a PDF are page furniture (headers, footers), footnotes, tables
// or formulas. Pure: no DOM, no PDF.js. Input is the paragraphs of every page (pdf-text.ts, with `box`) and each
// page's height and bottom edge (y0); output is one kind (or null: body text) per paragraph. Precedence: header/footer >
// footnote > table > formula. All geometry is in PDF units with y up; bands and the footnote zone are measured from the
// page's bottom edge y0 (page.view[1]), so a page box with a non-zero origin works when the caller passes y0.
//
// Heuristics and their limits:
// - Margin bands: the top band is the top max(8% of the page height, 36 pt), the bottom band the bottom one. A paragraph
//   is in a band only when its whole box is. A band paragraph is a header (top) or footer (bottom) when it is a page
//   number (isPageNumber: the pattern below, with a Roman numeral that is well formed and in one case, so "Mix",
//   "civil", "Vivid" are not numbers; any size) or when it repeats: the same text, with every run of digits read as
//   "#" and whitespace collapsed, in the same band at a height within 2% of the page height (x ignored, so odd/even
//   pages with mirrored headers count), on at least 3 pages, or on at least half of the pages (and at least 2) of a
//   document with fewer than 6 pages. A band paragraph taller than 1.15x the page's body height (a heading such as
//   "Question 3" or "Chapter 2" set as the first line of narrow-margin pages) is never furniture by repetition: wrongly
//   skipping content costs more than reading a header. A large lone page number is still a page number.
//   Limits: a header that changes on every page (a section title per page) and is not a page number is read;
//   furniture set lower than the band (a deep top margin) or larger than 1.15x the body text is read; page numbers
//   written "— 3 —" (em dash), "Page | 3", "p. 3" or "3 | Title" are not page numbers (they are furniture only by
//   repetition); a lowercase body word that is a valid numeral ("mix", "di", "vi") alone in the band is a page number;
//   a one-word body line that recurs at the same height on 3 pages inside the band is taken for furniture; on a
//   rotated page (/Rotate 90 or 270) the boxes are in unrotated user space, so "top" is the unrotated top edge and the
//   furniture of the displayed page is not found (a landscape page in a portrait document).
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
//   "$1,200", "-4%", with at least one digit: a dot leader ". . ." is not), and no run of 4 consecutive alphabetic words. Only a paragraph made mostly of numbers is caught;
//   text cells, and table rows that pdf-text.ts merged into prose paragraphs, are read.
// - Formulas (experimental): looksLikeFormula: contains "=" or a math symbol (∑∫√≤≥≈≠±×÷∂∞λπσμΔ) and fewer than 40%
//   of its tokens are alphabetic words of 4 letters or more. A formula inside a prose paragraph is read; a short prose
//   line with "=" ("x = 3 here") is skipped.

import type { ParaBox, PdfParagraph } from './pdf-text'

export type BlockKind = 'header' | 'footer' | 'footnote' | 'table' | 'formula'
/**
 * One page's paragraphs (reading order), its height (page.view[3] - page.view[1]) and the y of its bottom edge in PDF
 * user space (y0 = page.view[1], default 0): paragraph boxes are in user space, so the bands are measured from y0.
 */
export interface PdfPageText { page: number; height: number; y0?: number; paras: PdfParagraph[] }
/** kinds[pageIdx][paraIdx]: the kind of each paragraph (null: body text). footnoteMarks: page number -> marks. */
export interface Blocks { kinds: (BlockKind | null)[][]; footnoteMarks: Map<number, Set<string>> }

const BAND = 0.08 // of the page height
const BAND_MIN = 36 // pt
const REPEAT_Y = 0.02 // of the page height
const REPEAT_PAGES = 3
const SHORT_DOC = 6 // pages: below this, half of the pages is enough
const SMALL = 0.85 // of the body height
const FOOT_ZONE = 0.4 // of the page height, from the bottom
const LARGE = 1.15 // of the body height: a band paragraph taller than this is a heading, never furniture by repetition

const PAGE_NUMBER = /^(page\s*)?(\d{1,4}|[ivxlcdm]{1,7})(\s*(of|\/)\s*\d{1,4})?$|^[-–]\s*\d{1,4}\s*[-–]$/i
/** A well-formed Roman numeral (lowercase), 1 to 3999. */
const ROMAN = /^(?=.)m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/
const MARK = /^(\d{1,3}|[*†‡§¶])(?!\d|[.,]\d)/
const NUMERIC = /^[-+(]?[$€£]?[\d.,]+%?\)?$/ // and at least one digit (a dot leader is not a number)
const WORD = /^\p{L}+$/u
const MATH = /[=∑∫√≤≥≈≠±×÷∂∞λπσμΔ]/

/** The brief's page-number pattern; a Roman numeral must also be well formed and all lowercase or all uppercase. */
export function isPageNumber(text: string): boolean {
  const m = PAGE_NUMBER.exec(text.trim())
  if (!m) return false
  const num = m[2]
  if (num === undefined || /^\d/.test(num)) return true
  return (num === num.toLowerCase() || num === num.toUpperCase()) && ROMAN.test(num.toLowerCase())
}

const tokens = (text: string) => text.split(/\s+/).filter((t) => t !== '')
/** A token without its surrounding punctuation ("(sales," -> "sales"). */
const bare = (t: string) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')

/** Experimental: a row of numbers (see the header). */
export function looksLikeTable(text: string): boolean {
  const ts = tokens(text)
  if (ts.length < 4) return false
  if (ts.filter((t) => NUMERIC.test(t) && /\d/.test(t)).length < 0.6 * ts.length) return false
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

function bandOf(box: ParaBox | undefined, height: number, y0: number): Band {
  if (!box) return null
  const band = Math.max(BAND * height, BAND_MIN)
  if (box.bottom - y0 >= height - band) return 'top'
  if (box.top - y0 <= band) return 'bottom'
  return null
}

const repeatKey = (text: string) => text.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()

interface Candidate { page: number; band: Band; key: string; y: number } // y: box.bottom / page height

/**
 * For each band paragraph, whether its text recurs in its band at the same height on enough pages. Each group (band +
 * key) is sorted by y and scanned with a window of +-REPEAT_Y that counts distinct pages: O(n log n).
 */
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
    group.sort((a, b) => a.y - b.y)
    const inWindow = new Map<number, number>() // page -> candidates of that page in the window
    let lo = 0
    let hi = 0
    for (const c of group) {
      for (; hi < group.length && group[hi]!.y <= c.y + REPEAT_Y; hi++) {
        const pg = group[hi]!.page
        inWindow.set(pg, (inWindow.get(pg) ?? 0) + 1)
      }
      for (; group[lo]!.y < c.y - REPEAT_Y; lo++) {
        const pg = group[lo]!.page
        const left = inWindow.get(pg)! - 1
        if (left) inWindow.set(pg, left)
        else inWindow.delete(pg)
      }
      const n = inWindow.size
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
function footnotes(pg: PdfPageText, kinds: (BlockKind | null)[], bodyH: number | null): Set<string> {
  const marks = new Set<string>()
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
    const zone = p.box !== undefined && p.box.top - (pg.y0 ?? 0) < FOOT_ZONE * pg.height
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
  const bands = pages.map((pg) => pg.paras.map((p) => bandOf(p.box, pg.height, pg.y0 ?? 0)))
  const bodyHs = pages.map((pg, i) => bodyHeight(pg.paras, bands[i]!))
  const cands: Candidate[][] = pages.map((pg, i) =>
    pg.paras.map((p, j) => ({ page: i, band: bands[i]![j]!, key: repeatKey(p.text), y: ((p.box?.bottom ?? 0) - (pg.y0 ?? 0)) / pg.height })),
  )
  const repeats = recurring(cands.flat().filter((c) => c.band !== null), pages.length)

  const footnoteMarks = new Map<number, Set<string>>()
  const kinds = pages.map((pg, i) => {
    const ks: (BlockKind | null)[] = pg.paras.map((p, j) => {
      const band = bands[i]![j]!
      if (!band) return null
      const bodyH = bodyHs[i]!
      const large = bodyH !== null && p.box !== undefined && p.box.h > LARGE * bodyH
      if (isPageNumber(p.text) || (!large && repeats.has(cands[i]![j]!))) return band === 'top' ? 'header' : 'footer'
      return null
    })
    const marks = footnotes(pg, ks, bodyHs[i]!)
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

// PDF text model: turns PDF.js text-content items of one page into paragraphs in reading order, and paragraphs into
// the sentence items the reader plays plus, per sentence, the text-layer items to highlight. Pure: no DOM, no PDF.js.
//
// Heuristics (v1) and their limits:
// - Rows: items whose baselines (transform[5]) are within half an item height of each other share a row. Small items
//   (under 0.75x the median height: footnote markers, exponents, subscripts) then join the nearest row whose baseline
//   they sit within (0.7x its height above, 0.35x below), so "effect¹" and "mc²" read inline.
// - Fragments: a row splits where the horizontal gap between two items exceeds one median text height (wider than
//   any word space), so the two columns of a row become two fragments.
// - Columns: gaps in the x-projection of "narrow" fragments (narrower than 60% of the text width) that are at least one
//   median height wide, with at least two fragments wholly on each side, are candidate gutters; a candidate is a gutter
//   only if the two sides stand side by side (at least half of the smaller side, and 2, overlap vertically with text on
//   the other side), so a centered heading or page number over short lines is not a column. A fragment crossing a
//   gutter (a title or a full-width figure caption) is "spanning". Fragments are read top to bottom in bands:
//   consecutive spanning fragments form one stream; the non-spanning fragments between them are read column by
//   column (left column, then right). Limits: tables, side notes, ragged layouts and pages whose columns have
//   different vertical offsets can come out in a different order; rotated text is treated as horizontal.
// - Paragraphs: within a stream, a new paragraph starts when the gap between two lines' baselines exceeds 1.5x the
//   page's (lower) median line gap (with fewer than two gaps: 1.5x of 1.2x the median text height), or when the text
//   height most of the line is set in changes by more than 30% (a heading; one larger word does not count). A column
//   or band change always starts a new paragraph, so a paragraph that continues into the next column is read as two.
//   Paragraphs never continue across pages (v1).
// - Dehyphenation: a line ending in letter + "-" followed by a line starting with a lowercase letter is joined without
//   the hyphen ("exam-" + "ple" -> "example"); otherwise the hyphen stays ("Jean-" + "Pierre", "COVID-" + "19"). A genuine
//   lowercase compound broken at its hyphen ("well-" + "known") loses its hyphen.
import { segmentText } from '../text/segment'
import type { SentenceItem } from '../shared/types'
import { sentenceParts, type ItemPart } from './text-offsets'

export interface PdfTextItem { str: string; transform: number[]; width: number; height: number; hasEOL?: boolean }
/** Where one text-layer item's text sits in its paragraph's text (`end` exclusive); `raw` is the item's own `str`. */
export interface PdfItemRange { itemIndex: number; start: number; end: number; raw?: string }
/** itemIndexes index into that page's items. `ranges` (same items, reading order) maps the text back to them. */
export interface PdfParagraph { page: number; text: string; itemIndexes: number[]; ranges?: PdfItemRange[] }

interface Piece { index: number; raw: string; str: string; lead: boolean; trail: boolean; x0: number; x1: number; y: number; h: number }
interface Fragment { pieces: Piece[]; x0: number; x1: number; y: number; h: number }
interface Gutter { start: number; end: number }

const ROW_TOLERANCE = 0.5 // of the smaller height
const FRAGMENT_GAP = 1 // median heights
const NARROW = 0.6 // of the text width
const PARAGRAPH_GAP = 1.5 // x the reference line gap
const HEADING_RATIO = 1.3
const SMALL = 0.75 // of the median height: superscripts, subscripts, footnote markers
const SUPER_RISE = 0.7 // of the row height
const SUB_DROP = 0.35
const MAX_GUTTER_CHECKS = 3

function median(xs: number[], lower = false): number {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  if (s.length % 2 === 1) return s[mid]!
  return lower ? s[mid - 1]! : (s[mid - 1]! + s[mid]!) / 2
}

function toPiece(item: PdfTextItem, index: number): Piece | null {
  if (typeof item?.str !== 'string') return null
  const str = item.str.replace(/\s+/g, ' ').trim()
  if (str === '') return null
  const t = item.transform ?? []
  const x0 = t[4] ?? 0
  const h = item.height > 0 ? item.height : Math.hypot(t[2] ?? 0, t[3] ?? 0) || 10
  return { index, raw: item.str, str, lead: /^\s/.test(item.str), trail: /\s$/.test(item.str), x0, x1: x0 + Math.max(0, item.width || 0), y: t[5] ?? 0, h }
}

/** The height carrying most of the characters, and the baseline of the longest piece of that height. */
function dominant(pieces: Piece[]): { y: number; h: number } {
  const chars = new Map<number, number>()
  for (const p of pieces) chars.set(p.h, (chars.get(p.h) ?? 0) + p.str.length)
  let h = pieces[0]!.h
  for (const [k, n] of chars) if (n > chars.get(h)! || (n === chars.get(h)! && k > h)) h = k
  let anchor = pieces[0]!
  for (const p of pieces) if (p.h === h && (anchor.h !== h || p.str.length > anchor.str.length)) anchor = p
  return { y: anchor.y, h }
}

interface Row { y: number; h: number; pieces: Piece[] }

function groupRows(pieces: Piece[]): Row[] {
  const out: Row[] = []
  for (const p of [...pieces].sort((a, b) => b.y - a.y || a.x0 - b.x0)) {
    const row = out.at(-1)
    if (row && Math.abs(row.y - p.y) <= ROW_TOLERANCE * Math.min(row.h, p.h)) row.pieces.push(p)
    else out.push({ y: p.y, h: p.h, pieces: [p] })
  }
  return out
}

/** The row (sorted by y, descending) a small raised or lowered piece (superscript, subscript) belongs to, if any. */
function hostRow(rowList: Row[], p: Piece): Row | undefined {
  let lo = 0
  let hi = rowList.length // first row with y < p.y
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (rowList[mid]!.y >= p.y) lo = mid + 1
    else hi = mid
  }
  let best: Row | undefined
  for (const r of [rowList[lo - 1], rowList[lo]]) {
    if (!r || p.y < r.y - SUB_DROP * r.h || p.y > r.y + SUPER_RISE * r.h) continue
    if (!best || Math.abs(r.y - p.y) < Math.abs(best.y - p.y)) best = r
  }
  return best
}

/**
 * Pieces grouped into rows (top to bottom), each row sorted left to right. Rows are built from text of ordinary size;
 * a small piece (footnote marker, exponent, subscript) then joins the nearest row whose baseline it sits within
 * (up to 0.7 of that row's height above it, 0.35 below), so it is read inline instead of as a row of its own.
 */
function rows(pieces: Piece[], medH: number): Piece[][] {
  const normal = pieces.filter((p) => p.h >= SMALL * medH)
  const small = pieces.filter((p) => p.h < SMALL * medH)
  const out = groupRows(normal.length ? normal : small)
  const stray: Piece[] = []
  if (normal.length) {
    for (const p of small) {
      const row = hostRow(out, p)
      if (row) row.pieces.push(p)
      else stray.push(p)
    }
  }
  const all = stray.length ? [...out, ...groupRows(stray)] : out
  for (const r of all) r.y = dominant(r.pieces).y
  return all.sort((a, b) => b.y - a.y).map((r) => r.pieces.sort((a, b) => a.x0 - b.x0))
}

function fragment(pieces: Piece[]): Fragment {
  let x0 = Infinity
  let x1 = -Infinity
  for (const p of pieces) {
    x0 = Math.min(x0, p.x0)
    x1 = Math.max(x1, p.x1)
  }
  return { pieces, x0, x1, ...dominant(pieces) }
}

function fragments(rowList: Piece[][], medH: number): Fragment[] {
  const out: Fragment[] = []
  for (const row of rowList) {
    let cur: Piece[] = []
    for (const p of row) {
      const prev = cur.at(-1)
      if (prev && p.x0 - prev.x1 > FRAGMENT_GAP * medH) {
        out.push(fragment(cur))
        cur = []
      }
      cur.push(p)
    }
    if (cur.length) out.push(fragment(cur))
  }
  return out
}

/** Vertical extent of a fragment's text (from a little below its baseline to its cap height). */
const extent = (f: Fragment): [number, number] => [f.y - 0.25 * f.h, f.y + 0.75 * f.h]

/**
 * True when the fragments on the two sides of a candidate gutter really stand side by side: at least half of the
 * smaller side (and at least 2) overlap vertically with text on the other side. A centered heading or page number
 * above or below short left-aligned lines is not a column. O(n log n).
 */
function sideBySide(left: Fragment[], right: Fragment[]): boolean {
  const merged: [number, number][] = []
  for (const [lo, hi] of right.map(extent).sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1)
    if (last && lo <= last[1]) last[1] = Math.max(last[1], hi)
    else merged.push([lo, hi])
  }
  let overlapping = 0
  for (const f of left) {
    const [lo, hi] = extent(f)
    let a = 0
    let b = merged.length // first interval starting above hi
    while (a < b) {
      const mid = (a + b) >> 1
      if (merged[mid]![0] <= hi) a = mid + 1
      else b = mid
    }
    if (a > 0 && merged[a - 1]![1] >= lo) overlapping++
  }
  return overlapping >= Math.max(2, Math.ceil(0.5 * Math.min(left.length, right.length)))
}

function gutters(frags: Fragment[], medH: number): Gutter[] {
  if (frags.length < 4) return []
  let left = Infinity
  let right = -Infinity
  for (const f of frags) {
    left = Math.min(left, f.x0)
    right = Math.max(right, f.x1)
  }
  const narrow = frags.filter((f) => f.x1 - f.x0 < NARROW * (right - left)).sort((a, b) => a.x0 - b.x0)
  // Sorted by x0, every fragment before index i ends at or before the running end: before = i, after = n - i.
  const candidates: { g: Gutter; i: number }[] = []
  let end = -Infinity
  narrow.forEach((f, i) => {
    if (end !== -Infinity && f.x0 - end >= FRAGMENT_GAP * medH && i >= 2 && narrow.length - i >= 2) {
      candidates.push({ g: { start: end, end: f.x0 }, i })
    }
    end = Math.max(end, f.x1)
  })
  return candidates
    .sort((a, b) => b.g.end - b.g.start - (a.g.end - a.g.start))
    .slice(0, MAX_GUTTER_CHECKS) // the widest gaps only: keeps this O(n log n) on table-like pages
    .filter((c) => sideBySide(narrow.slice(0, c.i), narrow.slice(c.i)))
    .map((c) => c.g)
    .sort((a, b) => a.start - b.start)
}

/** Reading-order streams: a paragraph never continues from one stream into the next. */
function streams(frags: Fragment[], gs: Gutter[]): Fragment[][] {
  const spans = (f: Fragment) => gs.some((g) => f.x0 < g.start && f.x1 > g.end)
  const column = (f: Fragment) => gs.filter((g) => (f.x0 + f.x1) / 2 > g.end).length
  const out: Fragment[][] = []
  let band: Fragment[] = []
  let spanning: Fragment[] = []
  const flushBand = () => {
    for (let c = 0; c <= gs.length; c++) {
      const col = band.filter((f) => column(f) === c)
      if (col.length) out.push(col)
    }
    band = []
  }
  for (const f of [...frags].sort((a, b) => b.y - a.y || a.x0 - b.x0)) {
    if (spans(f)) {
      flushBand()
      spanning.push(f)
    } else {
      if (spanning.length) out.push(spanning)
      spanning = []
      band.push(f)
    }
  }
  if (spanning.length) out.push(spanning)
  flushBand()
  return out
}

interface Line { pieces: Piece[]; y: number; h: number }

function lines(stream: Fragment[]): Line[] {
  const out: Line[] = []
  for (const f of stream) {
    const line = out.at(-1)
    if (line && Math.abs(line.y - f.y) <= ROW_TOLERANCE * Math.min(line.h, f.h)) {
      line.pieces.push(...f.pieces)
      line.pieces.sort((a, b) => a.x0 - b.x0)
      line.h = Math.max(line.h, f.h)
    } else {
      out.push({ pieces: [...f.pieces], y: f.y, h: f.h })
    }
  }
  // The heading test compares the height most of a line is set in, not its largest word.
  for (const line of out) line.h = dominant(line.pieces).h
  return out
}

function assemble(page: number, paraLines: Line[]): PdfParagraph {
  let text = ''
  const ranges: PdfItemRange[] = []
  for (const line of paraLines) {
    line.pieces.forEach((p, i) => {
      if (text !== '') {
        const prev = line.pieces[i - 1]
        if (!prev) {
          // Line break. After "letter-" there is no space: the hyphen goes before a lowercase letter, else it stays.
          if (!/\p{L}-$/u.test(text)) {
            text += ' '
          } else if (/^\p{Ll}/u.test(p.str)) {
            text = text.slice(0, -1)
            const last = ranges.at(-1)!
            last.end = Math.min(last.end, text.length)
          }
        } else if (prev.trail || p.lead || p.x0 - prev.x1 > 0.15 * Math.min(prev.h, p.h)) {
          text += ' '
        }
      }
      const start = text.length
      text += p.str
      ranges.push({ itemIndex: p.index, start, end: text.length, raw: p.raw })
    })
  }
  return { page, text, itemIndexes: ranges.map((r) => r.itemIndex), ranges }
}

/** One page's text items -> paragraphs in reading order. Items with an empty or blank `str` are ignored. */
export function groupIntoParagraphs(page: number, items: PdfTextItem[]): PdfParagraph[] {
  const pieces = items.map(toPiece).filter((p): p is Piece => p !== null)
  if (pieces.length === 0) return []
  const medH = median(pieces.map((p) => p.h)) || 10
  const frags = fragments(rows(pieces, medH), medH)
  const lineGroups = streams(frags, gutters(frags, medH)).map(lines)

  const gaps: number[] = []
  for (const ls of lineGroups) for (let i = 1; i < ls.length; i++) gaps.push(ls[i - 1]!.y - ls[i]!.y)
  const reference = gaps.length >= 2 ? median(gaps, true) : 1.2 * medH

  const out: PdfParagraph[] = []
  for (const ls of lineGroups) {
    let cur: Line[] = []
    for (const line of ls) {
      const prev = cur.at(-1)
      const ratio = prev ? Math.max(prev.h, line.h) / Math.min(prev.h, line.h) : 1
      if (prev && (prev.y - line.y > PARAGRAPH_GAP * reference || ratio > HEADING_RATIO)) {
        out.push(assemble(page, cur))
        cur = []
      }
      cur.push(line)
    }
    if (cur.length) out.push(assemble(page, cur))
  }
  return out
}

/** One sentence's page, the text-layer items it covers and, with ranges, the exact part of each (text-offsets.ts). */
export interface PdfSentenceSpan { page: number; itemIndexes: number[]; parts?: ItemPart[] }

/**
 * Paragraphs (all pages, in order) -> the sentences to read and, for sentence i, the page and text-layer items it
 * covers (the items whose character range overlaps the sentence) with the raw character range of each. `items[i].id
 * === i`; `paragraph` counts the non-empty paragraphs. Without `ranges` a sentence maps to all of its paragraph's
 * items, whole.
 */
export function buildPdfItems(paras: PdfParagraph[]): { items: SentenceItem[]; spans: PdfSentenceSpan[] } {
  const items: SentenceItem[] = []
  const spans: PdfSentenceSpan[] = []
  let paragraph = 0
  for (const p of paras) {
    const segs = segmentText(p.text)
    if (segs.length === 0) continue
    for (const s of segs) {
      const parts = p.ranges ? sentenceParts(p.ranges, s.start, s.end) : []
      items.push({ id: items.length, text: s.text, paragraph })
      spans.push(parts.length ? { page: p.page, itemIndexes: parts.map((x) => x.itemIndex), parts } : { page: p.page, itemIndexes: [...p.itemIndexes] })
    }
    paragraph++
  }
  return { items, spans }
}

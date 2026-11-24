// PDF text model: turns PDF.js text-content items of one page into paragraphs in reading order, and paragraphs into
// the sentence items the reader plays plus, per sentence, the text-layer items to highlight. Pure: no DOM, no PDF.js.
//
// Heuristics (v1) and their limits:
// - Rows: items whose baselines (transform[5]) are within half an item height of each other share a row.
// - Fragments: a row splits where the horizontal gap between two items exceeds one median text height (wider than
//   any word space), so the two columns of a row become two fragments.
// - Columns: gaps in the x-projection of "narrow" fragments (narrower than 60% of the text width) that are at least one
//   median height wide, with at least two fragments wholly on each side, are column gutters. A fragment crossing a
//   gutter (a title or a full-width figure caption) is "spanning". Fragments are read top to bottom in bands:
//   consecutive spanning fragments form one stream; the non-spanning fragments between them are read column by
//   column (left column, then right). Limits: tables, side notes, ragged layouts and pages whose columns have
//   different vertical offsets can come out in a different order; rotated text is treated as horizontal.
// - Paragraphs: within a stream, a new paragraph starts when the gap between two lines' baselines exceeds 1.5x the
//   page's (lower) median line gap (with fewer than two gaps: 1.5x of 1.2x the median text height), or when the text
//   height changes by more than 30% (a heading). A column or band change always starts a new paragraph, so a
//   paragraph that continues into the next column is read as two. Paragraphs never continue across pages (v1).
// - Dehyphenation: a line ending in letter + "-" followed by a line starting with a lowercase letter is joined without
//   the hyphen ("exam-" + "ple" -> "example"); otherwise the hyphen stays ("Jean-" + "Pierre", "COVID-" + "19"). A genuine
//   lowercase compound broken at its hyphen ("well-" + "known") loses its hyphen.
import { segmentText } from '../text/segment'
import type { SentenceItem } from '../shared/types'

export interface PdfTextItem { str: string; transform: number[]; width: number; height: number; hasEOL?: boolean }
/** Where one text-layer item's text sits in its paragraph's text (`end` exclusive). */
export interface PdfItemRange { itemIndex: number; start: number; end: number }
/** itemIndexes index into that page's items. `ranges` (same items, reading order) maps the text back to them. */
export interface PdfParagraph { page: number; text: string; itemIndexes: number[]; ranges?: PdfItemRange[] }

interface Piece { index: number; str: string; lead: boolean; trail: boolean; x0: number; x1: number; y: number; h: number }
interface Fragment { pieces: Piece[]; x0: number; x1: number; y: number; h: number }
interface Gutter { start: number; end: number }

const ROW_TOLERANCE = 0.5 // of the smaller height
const FRAGMENT_GAP = 1 // median heights
const NARROW = 0.6 // of the text width
const PARAGRAPH_GAP = 1.5 // x the reference line gap
const HEADING_RATIO = 1.3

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
  return { index, str, lead: /^\s/.test(item.str), trail: /\s$/.test(item.str), x0, x1: x0 + Math.max(0, item.width || 0), y: t[5] ?? 0, h }
}

/** Pieces grouped into rows (top to bottom), each row sorted left to right. */
function rows(pieces: Piece[]): Piece[][] {
  const sorted = [...pieces].sort((a, b) => b.y - a.y || a.x0 - b.x0)
  const out: { y: number; h: number; pieces: Piece[] }[] = []
  for (const p of sorted) {
    const row = out.at(-1)
    if (row && Math.abs(row.y - p.y) <= ROW_TOLERANCE * Math.min(row.h, p.h)) row.pieces.push(p)
    else out.push({ y: p.y, h: p.h, pieces: [p] })
  }
  return out.map((r) => r.pieces.sort((a, b) => a.x0 - b.x0))
}

function fragment(pieces: Piece[]): Fragment {
  return {
    pieces,
    x0: Math.min(...pieces.map((p) => p.x0)),
    x1: Math.max(...pieces.map((p) => p.x1)),
    y: Math.max(...pieces.map((p) => p.y)),
    h: Math.max(...pieces.map((p) => p.h)),
  }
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

function gutters(frags: Fragment[], medH: number): Gutter[] {
  if (frags.length < 4) return []
  const left = Math.min(...frags.map((f) => f.x0))
  const width = Math.max(...frags.map((f) => f.x1)) - left
  const narrow = frags.filter((f) => f.x1 - f.x0 < NARROW * width).sort((a, b) => a.x0 - b.x0)
  const out: Gutter[] = []
  let end = -Infinity
  for (const f of narrow) {
    if (end !== -Infinity && f.x0 - end >= FRAGMENT_GAP * medH) {
      const g = { start: end, end: f.x0 }
      const before = narrow.filter((n) => n.x1 <= g.start).length
      const after = narrow.filter((n) => n.x0 >= g.end).length
      if (before >= 2 && after >= 2) out.push(g)
    }
    end = Math.max(end, f.x1)
  }
  return out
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
      ranges.push({ itemIndex: p.index, start, end: text.length })
    })
  }
  return { page, text, itemIndexes: ranges.map((r) => r.itemIndex), ranges }
}

/** One page's text items -> paragraphs in reading order. Items with an empty or blank `str` are ignored. */
export function groupIntoParagraphs(page: number, items: PdfTextItem[]): PdfParagraph[] {
  const pieces = items.map(toPiece).filter((p): p is Piece => p !== null)
  if (pieces.length === 0) return []
  const medH = median(pieces.map((p) => p.h)) || 10
  const frags = fragments(rows(pieces), medH)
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

/**
 * Paragraphs (all pages, in order) -> the sentences to read and, for sentence i, the page and text-layer items it
 * covers (the items whose character range overlaps the sentence). `items[i].id === i`; `paragraph` counts the
 * non-empty paragraphs. Without `ranges` a sentence maps to all of its paragraph's items.
 */
export function buildPdfItems(paras: PdfParagraph[]): { items: SentenceItem[]; spans: { page: number; itemIndexes: number[] }[] } {
  const items: SentenceItem[] = []
  const spans: { page: number; itemIndexes: number[] }[] = []
  let paragraph = 0
  for (const p of paras) {
    const segs = segmentText(p.text)
    if (segs.length === 0) continue
    for (const s of segs) {
      const hit = p.ranges?.filter((r) => r.start < s.end && r.end > s.start).map((r) => r.itemIndex) ?? []
      items.push({ id: items.length, text: s.text, paragraph })
      spans.push({ page: p.page, itemIndexes: hit.length ? hit : [...p.itemIndexes] })
    }
    paragraph++
  }
  return { items, spans }
}

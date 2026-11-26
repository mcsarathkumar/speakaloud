// Columns of one PDF page (pdf-text.ts, header: "Columns"): the gutters between side-by-side columns of text
// fragments, and the reading-order streams (full-width bands, then each band column by column). Pure.
import { markerKind } from './list-marker'

/**
 * One PDF.js text item, normalised: `str` is its whitespace-collapsed text, x0/x1 its horizontal extent, y its baseline.
 * `sup`: a small piece raised above the baseline of the row it joined (pdf-text.ts rows()).
 */
export interface Piece { index: number; raw: string; str: string; lead: boolean; trail: boolean; x0: number; x1: number; y: number; h: number; sup?: true }
/** A run of pieces on one row with no gap wider than FRAGMENT_GAP median heights. */
export interface Fragment { pieces: Piece[]; x0: number; x1: number; y: number; h: number }
export interface Gutter { start: number; end: number }

export const FRAGMENT_GAP = 1 // median heights
const NARROW = 0.6 // of the text width
const MAX_GUTTER_CHECKS = 3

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

/**
 * Candidate gutters: gaps of at least one median height in the x-projection of the narrow fragments, with at least
 * two fragments on each side; only the widest few that stand side by side are kept. A fragment that is a single list
 * marker is left out (a column of hanging markers is not a column of text); a marker inside a gutter moves its end.
 */
export function gutters(frags: Fragment[], medH: number): Gutter[] {
  if (frags.length < 4) return []
  let left = Infinity
  let right = -Infinity
  for (const f of frags) {
    left = Math.min(left, f.x0)
    right = Math.max(right, f.x1)
  }
  const lone = frags.filter((f) => f.pieces.length === 1 && markerKind(f.pieces[0]!.str) !== null)
  const narrow = frags.filter((f) => f.x1 - f.x0 < NARROW * (right - left) && !lone.includes(f)).sort((a, b) => a.x0 - b.x0)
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
    .map((c) => {
      // List markers of the right column hang inside the gap: the gutter ends where the leftmost of them starts, so
      // they belong to the column on their right (column() assigns by centre).
      const inside = lone.filter((f) => f.x0 >= c.g.start && f.x1 <= c.g.end)
      return inside.length ? { start: c.g.start, end: inside.reduce((m, f) => Math.min(m, f.x0), c.g.end) } : c.g
    })
    .sort((a, b) => a.start - b.start)
}

/** Reading-order streams: a paragraph never continues from one stream into the next. */
export function streams(frags: Fragment[], gs: Gutter[]): Fragment[][] {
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

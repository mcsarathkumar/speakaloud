// Character offsets of a sentence inside the text-layer items it covers. The paragraph text (pdf-text.ts) is built from
// each item's `str` with its whitespace collapsed and trimmed, joined by separators, and with a hyphen dropped at a
// line break before a lowercase letter; this maps sentence offsets in that text back to offsets in the RAW `item.str`
// (which is the text node of the item's span in the PDF.js text layer), so a band can start and end exactly at the
// sentence, mid-line. Pure: no DOM.
import type { PdfItemRange } from './pdf-text'

/** The part of text-layer item `itemIndex` a sentence covers: [from, to) in the raw `item.str`. */
export interface ItemPart { itemIndex: number; from: number; to: number }

const SPACE = /\s/

/** Length of `raw` with whitespace runs collapsed to one space and trimmed (pdf-text.ts `toPiece`). */
export function normalisedLength(raw: string): number {
  return raw.replace(/\s+/g, ' ').trim().length
}

/**
 * The raw offset of character `k` of the normalised text (a collapsed whitespace run maps to the start of its run).
 * `k` at or past the end maps to just after the last non-space character.
 */
export function rawOffset(raw: string, k: number): number {
  let i = 0
  while (i < raw.length && SPACE.test(raw[i]!)) i++
  let n = 0
  while (i < raw.length) {
    if (SPACE.test(raw[i]!)) {
      let j = i
      while (j < raw.length && SPACE.test(raw[j]!)) j++
      if (j === raw.length) break // trailing whitespace is not in the normalised text
      if (n >= k) return i
      n++
      i = j
      continue
    }
    if (n >= k) return i
    n++
    i++
  }
  return i
}

/** The raw offset just after normalised character `k - 1` (an exclusive end), clamped to the last non-space. */
export function rawEnd(raw: string, k: number): number {
  const end = rawOffset(raw, Number.POSITIVE_INFINITY)
  if (k <= 0) return Math.min(rawOffset(raw, 0), end)
  return Math.min(rawOffset(raw, k - 1) + 1, end)
}

/**
 * The raw parts of the sentence [start, end) (offsets in the paragraph text) in each item range it overlaps, in
 * reading order. A sentence that runs to the end of an item takes the whole rest of it, including a hyphen dropped at
 * the line break. Without a range's `raw` text the normalised offsets are used as they are.
 */
export function sentenceParts(ranges: readonly PdfItemRange[], start: number, end: number): ItemPart[] {
  const out: ItemPart[] = []
  for (const r of ranges) {
    if (!(r.start < end && r.end > start)) continue
    const len = r.raw === undefined ? r.end - r.start : normalisedLength(r.raw)
    const a = Math.max(start, r.start) - r.start
    const b = end >= r.end ? len : end - r.start
    out.push(r.raw === undefined ? { itemIndex: r.itemIndex, from: a, to: b } : { itemIndex: r.itemIndex, from: rawOffset(r.raw, a), to: rawEnd(r.raw, b) })
  }
  return out
}

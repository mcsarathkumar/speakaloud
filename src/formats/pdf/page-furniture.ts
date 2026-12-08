// Page numbers and running headers or footers, left out of what is read. Deliberately narrow, so that nothing of the
// text itself goes: only a paragraph wholly in the top or bottom margin that is a bare page number, or that is repeated
// (numbers aside) at the same height on at least three pages and is not set larger than the body text, as a heading is.
// Footnotes, tables and citations are left alone. A header that sits close enough to the text to join its paragraph is
// read. Pure: no DOM, no PDF.js.
import type { PdfParagraph } from './pdf-text'

const MARGIN = 0.08 // of the page's height
const REPEATS = 3 // pages
const SAME_HEIGHT = 6 // points
const HEADING = 1.1 // x the body text size

const ROMAN = '(?=[ivxl])(?:xl|l?x{0,3})(?:ix|iv|v?i{0,3})'
const PAGE_NUMBER = new RegExp(`^(?:page\\s+)?[-–—\\s]*(?:\\d{1,4}|${ROMAN})[-–—\\s]*(?:(?:of|/)\\s*\\d{1,4})?$`, 'i')

/** A paragraph in a margin: how far its first line is from that edge, and its text with the numbers blanked. */
interface Edge { para: PdfParagraph; side: 'top' | 'bottom'; from: number; key: string }

function edgeOf(para: PdfParagraph, view: readonly number[]): Edge | null {
  const [, bottom = 0, , top = 0] = view
  const margin = (top - bottom) * MARGIN
  const at = para.place
  if (!at) return null
  const key = para.text.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ')
  if (at.low >= top - margin) return { para, side: 'top', from: top - at.high, key }
  if (at.high <= bottom + margin) return { para, side: 'bottom', from: at.low - bottom, key }
  return null
}

/** The size most of the document's characters are set in. */
function bodySize(paragraphs: readonly PdfParagraph[]): number {
  const chars = new Map<number, number>()
  for (const p of paragraphs) if (p.place) chars.set(p.place.size, (chars.get(p.place.size) ?? 0) + p.text.length)
  let size = 0
  for (const [k, n] of chars) if (n > (chars.get(size) ?? 0)) size = k
  return size
}

/** `paragraphs` without the page furniture; all of them when nothing else would be left. `viewOf`: the page's box. */
export function withoutPageFurniture(paragraphs: PdfParagraph[], viewOf: (page: number) => readonly number[]): PdfParagraph[] {
  const edges = paragraphs.map((p) => edgeOf(p, viewOf(p.page))).filter((e): e is Edge => e !== null)
  const alike = new Map<string, Edge[]>()
  for (const e of edges) {
    const k = `${e.side} ${e.key}`
    alike.set(k, [...(alike.get(k) ?? []), e])
  }
  const largest = bodySize(paragraphs) * HEADING
  const repeated = (e: Edge): boolean =>
    e.para.place!.size <= largest &&
    new Set(alike.get(`${e.side} ${e.key}`)!.filter((o) => Math.abs(o.from - e.from) <= SAME_HEIGHT).map((o) => o.para.page)).size >= REPEATS
  const furniture = new Set(edges.filter((e) => PAGE_NUMBER.test(e.para.text.trim()) || repeated(e)).map((e) => e.para))
  const rest = paragraphs.filter((p) => !furniture.has(p))
  return rest.length ? rest : paragraphs
}

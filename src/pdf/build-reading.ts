// What the PDF viewer reads under the Auto-Skip settings: the paragraphs of every page minus the skipped block kinds
// (skip-blocks.ts), with the text cuts (skip-text.ts) left out of the spoken text, turned into sentence items and
// their text-layer spans (pdf-items.ts). The classification (Blocks) does not depend on the settings: the viewer
// computes it once per document and rebuilds from it when a category is switched. mapSentenceIndex finds where a
// read in progress continues in the rebuilt reading. Pure: no DOM, no PDF.js, no chrome.*.
import type { SentenceItem } from '../shared/types'
import type { SkipSettings } from '../shared/settings'
import type { PdfParagraph } from './pdf-text'
import { buildPdfItems, type PdfSentenceSpan } from './pdf-items'
import type { BlockKind, Blocks, PdfPageText } from './skip-blocks'
import { footnoteRefCuts, mergeCuts, textCuts } from './skip-text'

/** The setting that skips each block kind. */
const KIND_SETTING: Record<BlockKind, keyof SkipSettings> = {
  header: 'headers',
  footer: 'footers',
  footnote: 'footnotes',
  table: 'tables',
  formula: 'formulas',
}

/**
 * One page for classifyBlocks from PDF.js's page.view ([x0, y0, x1, y1], the page box in user space): its height and
 * its bottom edge y0, so the margin bands are measured from the page box even when its origin is not 0.
 */
export function pageText(page: number, view: readonly number[], paras: PdfParagraph[]): PdfPageText {
  const y0 = view[1] ?? 0
  return { page, height: (view[3] ?? 0) - y0, y0, paras }
}

const NO_MARKS: ReadonlySet<string> = new Set()

export function buildReading(pages: PdfPageText[], blocks: Blocks, skip: SkipSettings): { items: SentenceItem[]; spans: PdfSentenceSpan[] } {
  const kept: PdfParagraph[] = []
  pages.forEach((pg, i) =>
    pg.paras.forEach((p, j) => {
      const kind = blocks.kinds[i]?.[j] ?? null
      if (kind === null || !skip[KIND_SETTING[kind]]) kept.push(p)
    }),
  )
  const cuts = (p: PdfParagraph) =>
    mergeCuts([...textCuts(p.text, skip), ...(skip.footnotes ? footnoteRefCuts(p, blocks.footnoteMarks.get(p.page) ?? NO_MARKS) : [])])
  return buildPdfItems(kept, { cuts })
}

/** Every paragraph of every page, numbered in reading order (the key mapSentenceIndex compares). */
export function paragraphOrder(pages: PdfPageText[]): Map<PdfParagraph, number> {
  const order = new Map<PdfParagraph, number>()
  for (const pg of pages) for (const p of pg.paras) order.set(p, order.size)
  return order
}

type Key = [number, number]
const keyOf = (s: PdfSentenceSpan | undefined, order: Map<PdfParagraph, number>): Key | null => {
  const para = s?.source?.para
  const n = para ? order.get(para) : undefined
  return n === undefined || !s?.source ? null : [n, s.source.start]
}
const atOrAfter = (a: Key, b: Key): boolean => a[0] > b[0] || (a[0] === b[0] && a[1] >= b[1])

/**
 * Where sentence `oldIndex` of the old reading continues in the new one: the first new sentence whose key (paragraph
 * order, start in the paragraph) is at or after the old sentence's, so the same sentence keeps its place and a skipped
 * one moves on to the next kept sentence; past the end, the last sentence. Without a key (no source),
 * min(oldIndex, newSpans.length - 1). Always a valid index (0 when the new reading is empty).
 */
export function mapSentenceIndex(oldSpans: PdfSentenceSpan[], newSpans: PdfSentenceSpan[], oldIndex: number, order: Map<PdfParagraph, number>): number {
  const last = Math.max(0, newSpans.length - 1)
  const key = keyOf(oldSpans[oldIndex], order)
  if (!key) return Math.max(0, Math.min(oldIndex, last))
  // One linear pass (once per rebuild); a new span without a key is passed over.
  const at = newSpans.findIndex((s) => {
    const k = keyOf(s, order)
    return k !== null && atOrAfter(k, key)
  })
  return at === -1 ? last : at
}

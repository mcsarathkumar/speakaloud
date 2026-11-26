// Paragraphs (pdf-text.ts) -> the sentence items the reader plays and, per sentence, the text-layer items to
// highlight. A paragraph that starts with a list marker is segmented without it, so the marker never becomes a
// sentence ("1." on its own) and an inline "Ajay 3. The" is never split at the next item's marker; the first sentence
// still starts at offset 0, so its band and click target include the marker. Ordinals are spoken ("2. Against ...");
// bullets are cut from the spoken text. Pure: no DOM, no PDF.js.
import { segmentText } from '../text/segment'
import type { SentenceItem } from '../shared/types'
import type { PdfParagraph } from './pdf-text'
import { spokenText, type Cut } from './spoken-text'
import { sentenceParts, type ItemPart } from './text-offsets'

/** Where a sentence comes from: [start, end) in its paragraph's text and the cuts applied to its spoken text. */
export interface SpanSource { para: PdfParagraph; start: number; end: number; cuts: Cut[] }

/** One sentence's page, the text-layer items it covers and, with ranges, the exact part of each (text-offsets.ts). */
export interface PdfSentenceSpan { page: number; itemIndexes: number[]; parts?: ItemPart[]; source?: SpanSource }

const SPEAKABLE = /[\p{L}\p{N}]/u

/** Sentence ranges [start, end) of a paragraph's text; with a marker, the first one starts at 0 (on the marker). */
function sentenceRanges(p: PdfParagraph): { start: number; end: number }[] {
  const m = p.marker
  if (!m) return segmentText(p.text)
  const segs = segmentText(p.text.slice(m.end)).map((s) => ({ start: s.start + m.end, end: s.end + m.end }))
  if (segs[0]) segs[0].start = 0
  return segs
}

/**
 * Paragraphs (all pages, in order) -> the sentences to read and, for sentence i, the page and text-layer items it
 * covers (the items whose character range overlaps the sentence) with the raw character range of each. `items[i].id
 * === i`; `paragraph` counts the paragraphs that give at least one sentence. Without `ranges` a sentence maps to all
 * of its paragraph's items, whole. An item's text is the spoken text of its range minus the cuts (a bullet, plus
 * `opts.cuts`); a sentence with no letter or digit left is dropped.
 */
export function buildPdfItems(paras: PdfParagraph[], opts: { cuts?(p: PdfParagraph): Cut[] } = {}): { items: SentenceItem[]; spans: PdfSentenceSpan[] } {
  const items: SentenceItem[] = []
  const spans: PdfSentenceSpan[] = []
  let paragraph = 0
  for (const p of paras) {
    const cuts: Cut[] = [...(p.marker?.kind === 'bullet' ? [{ start: 0, end: p.marker.end }] : []), ...(opts.cuts?.(p) ?? [])]
    const before = items.length
    for (const s of sentenceRanges(p)) {
      const text = spokenText(p.text, s.start, s.end, cuts).text
      if (!SPEAKABLE.test(text)) continue
      items.push({ id: items.length, text, paragraph })
      if (!p.ranges) {
        spans.push({ page: p.page, itemIndexes: [...p.itemIndexes] })
        continue
      }
      const parts = sentenceParts(p.ranges, s.start, s.end)
      const source: SpanSource = { para: p, start: s.start, end: s.end, cuts }
      spans.push(parts.length ? { page: p.page, itemIndexes: parts.map((x) => x.itemIndex), parts, source } : { page: p.page, itemIndexes: [...p.itemIndexes], source })
    }
    if (items.length > before) paragraph++
  }
  return { items, spans }
}

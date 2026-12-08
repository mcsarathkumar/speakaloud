// The PDF text layer as the reader's sentence targets: a WeakMap filled as each page's text layer is built, plus the
// pure reverse index of sentence-map.ts. Pages whose text layer is not built yet have no mapped spans.
import type { BandPart } from '../../highlight/sentence-bands'
import type { ReadingTargets } from '../../highlight/sentence-pointer'
import { buildSentenceIndex, sentenceAt, type ItemHit, type SentenceSpan } from '../../formats/pdf/sentence-map'

/** Sentence `span`'s band parts over its page's text-layer spans `divs` (span i = item i); missing spans are skipped. */
export function bandParts(span: SentenceSpan, divs: readonly HTMLElement[]): BandPart[] {
  const parts = span.parts ?? span.itemIndexes.map((itemIndex) => ({ itemIndex, from: undefined, to: undefined }))
  const out: BandPart[] = []
  for (const p of parts) {
    const el = divs[p.itemIndex]
    if (el) out.push(p.from === undefined ? { el } : { el, from: p.from, to: p.to })
  }
  return out
}

export class SentenceTargets implements ReadingTargets {
  private items = new WeakMap<HTMLElement, { page: number; item: number }>()
  private pages = new Map<number, HTMLElement[]>()
  private spans: SentenceSpan[] = []
  private index = new Map<string, ItemHit[]>()
  private subs = new Set<() => void>()

  /** The sentences' pages and items (known once the whole PDF's text is extracted). */
  setSpans(spans: SentenceSpan[]): void {
    this.spans = spans
    this.index = buildSentenceIndex(spans)
    this.changed()
  }

  /** Page `page`'s text-layer spans: span i is text item i (marked content is excluded). */
  register(page: number, divs: HTMLElement[]): void {
    this.pages.set(page, divs)
    divs.forEach((el, item) => this.items.set(el, { page, item }))
    this.changed()
  }

  /** The text layers changed size (zoom): what was measured on them is stale. */
  relayout(): void {
    this.changed()
  }

  /** Calls `cb` whenever spans are set, a page's text layer is registered or the pages are resized. */
  onChange(cb: () => void): () => void {
    this.subs.add(cb)
    return () => void this.subs.delete(cb)
  }

  private changed(): void {
    for (const cb of [...this.subs]) cb()
  }

  /**
   * The sentence read by the text-layer span `target`, if it is one: the one holding raw character `offset` of the
   * span's text (a caret position), or the span's earliest sentence without an offset.
   */
  sentenceOf(target: EventTarget | null, offset?: number): number | undefined {
    if (!(target instanceof HTMLElement)) return undefined
    const at = this.items.get(target)
    return at ? sentenceAt(this.index, at.page, at.item, offset) : undefined
  }

  /** The page sentence `index` is on (undefined for an unknown sentence). */
  pageOf(index: number): number | undefined {
    return this.spans[index]?.page
  }

  /** The rendered spans of sentence `index` (none while its page has no text layer). */
  elementsOf(index: number): HTMLElement[] {
    const span = this.spans[index]
    const divs = span && this.pages.get(span.page)
    if (!span || !divs) return []
    return span.itemIndexes.map((i) => divs[i]).filter((el): el is HTMLElement => !!el)
  }

  /** The exact parts of sentence `index` to draw (none while its page has no text layer). */
  partsOf(index: number): BandPart[] {
    const span = this.spans[index]
    const divs = span && this.pages.get(span.page)
    return span && divs ? bandParts(span, divs) : []
  }
}

// The viewer's Auto-Skip state for one document: the block classification and paragraph order, worked out once (they
// do not depend on the settings), the current spans, and what the shell shows for a skip setting. start() builds the
// first reading; update() rebuilds when the skip settings change (from the dialog here or another tab), hands the
// shell the new items with mapIndex (use-read-rebuild.ts continues a read in progress) and clears the reading band.
// When the settings skip everything but the PDF has text, the shell shows ALL_SKIPPED_NOTICE (with a button to the
// dialog) instead of the misleading "no text" notice; switching a category off brings the items back, no reload.
import type { SentenceItem } from '../shared/types'
import type { SkipSettings } from '../shared/settings'
import { buildReading, mapSentenceIndex, paragraphOrder } from './build-reading'
import type { Notice } from './notice'
import type { PdfParagraph } from './pdf-text'
import type { PdfSentenceSpan } from './pdf-items'
import type { ReaderShellProps } from './reader-shell'
import { classifyBlocks, type Blocks, type PdfPageText } from './skip-blocks'

export const ALL_SKIPPED_NOTICE: Notice = { kind: 'all-skipped', message: 'Everything here is skipped by Auto-Skip Content.' }

/** Nothing skipped: is there anything to read at all? */
const NO_SKIP: SkipSettings = {
  headers: false, footers: false, footnotes: false, tables: false, formulas: false,
  urls: false, citations: false, parentheses: false, brackets: false, braces: false,
}

export interface SkipReadingDeps {
  show(patch: Partial<ReaderShellProps>): void
  setSpans(spans: PdfSentenceSpan[]): void
  /** Clears the reading band (the restarted read draws it again). */
  clearBand(): void
  /** The notice shown alongside readable items (e.g. "only the first N pages"), else null. */
  notice: Notice | null
  /** Tests: the classifier (classifyBlocks). */
  classify?(pages: PdfPageText[]): Blocks
}

export class SkipReading {
  private readonly blocks: Blocks
  private readonly order: Map<PdfParagraph, number>
  private key: string | null = null
  /** A switch made before start(): newer than (or equal to) the settings start() was given. */
  private pending: SkipSettings | null = null
  /** start() found no text at all: nothing to rebuild, ever. */
  private noText = false
  private items: SentenceItem[] | null = null
  private current: PdfSentenceSpan[] = []

  constructor(private readonly pages: PdfPageText[], private readonly d: SkipReadingDeps) {
    this.blocks = (d.classify ?? classifyBlocks)(pages)
    this.order = paragraphOrder(pages)
  }

  /** The spans of the current reading (sentence i -> page and text-layer items). */
  get spans(): PdfSentenceSpan[] {
    return this.current
  }

  /** The first reading. False when the PDF has no text at all: the caller shows the no-text notice. */
  start(loaded: SkipSettings): boolean {
    const skip = this.pending ?? loaded
    this.pending = null
    this.key = JSON.stringify(skip)
    const r = this.build(skip)
    if (r.items.length === 0) {
      if (buildReading(this.pages, this.blocks, NO_SKIP).items.length === 0) {
        this.noText = true // the caller shows the no-text notice; no skip setting can change that
        return false
      }
      this.d.show({ items: null, notice: ALL_SKIPPED_NOTICE })
      return true
    }
    this.items = r.items
    this.d.show({ items: r.items, notice: this.d.notice })
    return true
  }

  /**
   * The skip settings now (any settings change): rebuilds when they differ from the last ones. Before start() it is
   * remembered for start(); for a PDF with no text at all it does nothing.
   */
  update(skip: SkipSettings): void {
    if (this.noText) return
    if (this.key === null) {
      this.pending = skip
      return
    }
    const key = JSON.stringify(skip)
    if (key === this.key) return
    this.key = key
    const old = this.current
    const r = this.build(skip)
    this.d.clearBand()
    const mapIndex = (i: number) => mapSentenceIndex(old, r.spans, i, this.order)
    if (r.items.length === 0) {
      // Nothing left: a read in progress stops (the shell sees empty items); never-shown items stay null.
      this.items = this.items === null ? null : []
      this.d.show({ items: this.items, notice: ALL_SKIPPED_NOTICE, mapIndex })
      return
    }
    this.items = r.items
    this.d.show({ items: r.items, mapIndex, notice: this.d.notice, localState: null })
  }

  private build(skip: SkipSettings): { items: SentenceItem[]; spans: PdfSentenceSpan[] } {
    const r = buildReading(this.pages, this.blocks, skip)
    this.current = r.spans
    this.d.setSpans(r.spans)
    return r
  }
}

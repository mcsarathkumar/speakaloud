// The book's sentences, each wrapped in spans of our own (the page is built by the reader, so it may be changed). With
// that, hover, click-to-jump, bands and scrolling work as they do over a PDF's text layer: a span holds one text node.
import { subRanges } from '../../content/overlay/word'
import type { PdfSentenceSpan } from '../../formats/pdf/pdf-items'
import type { SentenceTargets } from '../../reader/sentence-pointer'
import type { BandPart } from '../../reader/sentence-bands'
import type { SentenceItem } from '../../shared/types'
import { extractElement } from '../../text/extract'

/** The characters of one text node that belong to sentence `sentence`. */
interface Slice { node: Text; from: number; to: number; sentence: number }

function slicesOf(range: Range, sentence: number): Slice[] {
  const root = range.commonAncestorContainer
  const nodes: Text[] = []
  if (root.nodeType === Node.TEXT_NODE) nodes.push(root as Text)
  else {
    const walker = root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (range.intersectsNode(n)) nodes.push(n as Text)
  }
  return nodes
    .map((node) => ({ node, sentence, from: node === range.startContainer ? range.startOffset : 0, to: node === range.endContainer ? range.endOffset : node.length }))
    .filter((s) => s.to > s.from)
}

export class BookSentences implements Pick<SentenceTargets, 'onChange' | 'sentenceOf' | 'elementsOf' | 'partsOf' | 'pageOf'> {
  readonly items: SentenceItem[] = []
  /** One per sentence, in the PDF reader's form, so Play-from-page, resume and the word highlight work unchanged. */
  readonly spans: PdfSentenceSpan[] = []
  private elements: HTMLElement[][] = []
  private owner = new WeakMap<Element, number>()
  private subs = new Set<() => void>()
  private readonly sink = document.implementation.createHTMLDocument()

  /** Extracts chapter number `page`'s sentences (from 1) and wraps them. The chapter must be in the document. */
  add(chapter: HTMLElement, page: number): void {
    const found = extractElement(chapter)
    const base = this.items.length
    const paragraphs = this.items.length ? this.items[base - 1]!.paragraph + 1 : 0
    const slices: Slice[] = []
    found.items.forEach((item, i) => {
      const index = base + i
      this.items.push({ id: index, text: item.text, paragraph: paragraphs + item.paragraph })
      const para = { page, text: item.text, itemIndexes: [] }
      this.spans.push({ page, itemIndexes: [], source: { para, start: 0, end: item.text.length, cuts: [] } })
      this.elements.push([])
      for (const range of found.ranges[i]!) {
        slices.push(...slicesOf(range, index))
        // A Range is updated on every change to its document until it is garbage collected: thousands of them made
        // each split below slow. Moved to another document, they cost nothing.
        range.setStart(this.sink, 0)
      }
    })
    // Last to first, so that splitting a text node leaves the offsets of the slices still to do alone.
    for (let i = slices.length - 1; i >= 0; i--) {
      const { node, from, to, sentence } = slices[i]!
      if (to < node.length) node.splitText(to)
      const text = from > 0 ? node.splitText(from) : node
      const span = chapter.ownerDocument.createElement('span')
      span.className = 'os-s'
      text.replaceWith(span)
      span.append(text)
      this.elements[sentence]!.unshift(span)
      this.owner.set(span, sentence)
    }
  }

  onChange(cb: () => void): () => void {
    this.subs.add(cb)
    return () => void this.subs.delete(cb)
  }

  /** The pages changed size. */
  relayout(): void {
    for (const cb of [...this.subs]) cb()
  }

  sentenceOf(target: EventTarget | null): number | undefined {
    return target instanceof Element ? this.owner.get(target) : undefined
  }

  elementsOf(index: number): HTMLElement[] {
    return this.elements[index] ?? []
  }

  pageOf(index: number): number | undefined {
    return this.spans[index]?.page
  }

  partsOf(index: number): BandPart[] {
    return this.elementsOf(index).map((el) => ({ el, from: 0, to: el.textContent!.length }))
  }

  /** The characters [from, to) of sentence `index`'s text, as band parts (the word box, a search match). */
  partsWithin(index: number, from: number, to: number): BandPart[] {
    const ranges = this.elementsOf(index).map((el) => {
      const range = el.ownerDocument.createRange()
      range.selectNodeContents(el)
      return range
    })
    return subRanges(ranges, this.items[index]?.text ?? '', from, to).map((r) => ({
      el: r.startContainer.parentElement!,
      from: r.startOffset,
      to: r.endOffset,
    }))
  }
}

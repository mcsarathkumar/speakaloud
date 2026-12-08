// The book's sentences, each wrapped in spans of our own (the page is built by the reader, so it may be changed). With
// that, hover, click-to-jump, bands and scrolling work as they do over a PDF's text layer: a span holds one text node.
import { subRanges } from '../../highlight/dom-words'
import type { ReadingTargets } from '../../highlight/sentence-pointer'
import type { BandPart } from '../../highlight/sentence-bands'
import type { SentenceItem } from '../../shared/types'
import { extractElement } from '../../text/extract'

/** The characters of one text node that belong to sentence `sentence`. */
interface Slice { node: Text; from: number; to: number; sentence: number }

/** In these, a span around the line breaks of the source would become a cell or an item of its own. */
const STRUCTURE = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr', 'ul', 'ol'])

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
    .filter((s) => s.to > s.from && !(STRUCTURE.has(s.node.parentElement?.localName ?? '') && !s.node.data.trim()))
}

export class BookSentences implements ReadingTargets {
  readonly items: SentenceItem[] = []
  /** The section (from 1) of each sentence. */
  readonly places: { page: number }[] = []
  private elements: HTMLElement[][] = []
  private owner = new WeakMap<Element, number>()
  private subs = new Set<() => void>()
  private readonly sink = document.implementation.createHTMLDocument()

  /** Extracts section number `page`'s sentences and wraps them. The section must be in the document. */
  add(chapter: HTMLElement, page: number): void {
    const found = extractElement(chapter)
    const base = this.items.length
    const paragraphs = this.items.length ? this.items[base - 1]!.paragraph + 1 : 0
    const slices: Slice[] = []
    found.items.forEach((item, i) => {
      const index = base + i
      this.items.push({ id: index, text: item.text, paragraph: paragraphs + item.paragraph })
      this.places.push({ page })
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
    return this.places[index]?.page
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

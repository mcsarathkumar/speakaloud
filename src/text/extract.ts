import type { ErrorInfo, SentenceItem } from '../shared/types'
import { segmentText } from './segment'

export interface ReaderDoc { title: string; items: SentenceItem[]; ranges: Range[] } // ranges[i] belongs to items[i]

const BLOCKS = 'div, p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption, dd, td'
const SKIP = 'nav, aside, footer, form, script, style, noscript, pre, button, select, textarea, [aria-hidden="true"], ' +
  '[role="navigation"], [role="banner"], [role="complementary"], [role="contentinfo"], [role="search"]'

/** A slice [from, to) of a text node that belongs to the readable text. */
interface Piece { node: Text; from: number; to: number }

function isHidden(el: Element): boolean {
  if (typeof el.checkVisibility === 'function') return !el.checkVisibility({ visibilityProperty: true })
  if (el.hasAttribute('hidden')) return true
  const cs = el.ownerDocument.defaultView?.getComputedStyle(el)
  return cs?.display === 'none' || cs?.visibility === 'hidden'
}

const isSkipped = (el: Element) => el.matches(SKIP) || isHidden(el)

const noText = (message: string): { error: ErrorInfo } => ({ error: { kind: 'no-text', message } })

/**
 * Collect readable text pieces under `root`, grouped by their innermost block.
 * Blocks are p, li, h1-h6, blockquote, figcaption, dd, td and also div (so div-only pages are not
 * silently empty). Nested blocks (<li><p>, <blockquote><p>, <div><div>) are never read twice: every
 * text node belongs only to its nearest block ancestor, so an outer block only keeps its own direct
 * text. <br> is a run boundary (like a skipped element), so words are never joined across it and
 * br-separated lines become separate sentences. Groups are in document order.
 */
function collectBlocks(root: Node, doc: Document, within?: Range): Piece[][] {
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      if (n.nodeType !== 1) return NodeFilter.FILTER_ACCEPT
      if ((n as Element).localName === 'br') { gen++; return NodeFilter.FILTER_ACCEPT } // a line break ends the current run
      if (!isSkipped(n as Element)) return NodeFilter.FILTER_ACCEPT
      gen++ // a skipped element interrupts the block's text: later text must not share a Range with earlier text
      return NodeFilter.FILTER_REJECT
    },
  })
  // A group is a run of pieces that is contiguous in the document, so one Range per sentence never covers skipped
  // or nested-block text. `gen` bumps at every interruption (skipped element, or switching to another block).
  let gen = 0
  let lastBlock: Element | undefined
  const out: Piece[][] = []
  const current = new Map<Element, { gen: number; pieces: Piece[] }>()
  const consider = (node: Text) => {
    let from = 0
    let to = node.data.length
    if (within) {
      if (!within.intersectsNode(node)) return
      if (node === within.startContainer) from = within.startOffset
      if (node === within.endContainer) to = within.endOffset
    }
    if (to <= from) return
    const parent = node.parentElement
    if (!parent) return
    let block = parent.closest(BLOCKS)
    if (!block || !root.contains(block)) {
      if (!within) return // page mode: loose text outside any block is not read
      block = parent
    }
    if (block !== lastBlock) gen++
    lastBlock = block
    let g = current.get(block)
    if (!g || g.gen !== gen) {
      g = { gen, pieces: [] }
      current.set(block, g)
      out.push(g.pieces)
    }
    g.pieces.push({ node, from, to })
  }
  if (root.nodeType === 3) consider(root as Text)
  else for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeType === 3) consider(n as Text)
  return out
}

/** Map a [start, end) offset in the concatenated piece text to a DOM Range. */
function toRange(doc: Document, pieces: Piece[], start: number, end: number): Range {
  const range = doc.createRange()
  let pos = 0
  let gotStart = false
  for (const p of pieces) {
    const len = p.to - p.from
    if (!gotStart && start < pos + len) { range.setStart(p.node, p.from + start - pos); gotStart = true }
    if (gotStart && end <= pos + len) { range.setEnd(p.node, p.from + end - pos); break } // end at a boundary stays in the earlier node
    pos += len
  }
  return range
}

function build(doc: Document, groups: Piece[][]): ReaderDoc | { error: ErrorInfo } {
  const locale = doc.documentElement.lang || undefined
  const items: SentenceItem[] = []
  const ranges: Range[] = []
  let paragraph = 0
  for (const pieces of groups) {
    const raw = pieces.map((p) => p.node.data.slice(p.from, p.to)).join('')
    const segs = segmentText(raw, { locale })
    if (!segs.length) continue
    for (const s of segs) {
      items.push({ id: items.length, text: s.text, paragraph })
      ranges.push(toRange(doc, pieces, s.start, s.end))
    }
    paragraph++
  }
  return { title: doc.title, items, ranges }
}

export function extractPage(doc: Document): ReaderDoc | { error: ErrorInfo } {
  const root = doc.querySelector('article') ?? doc.querySelector('main, [role="main"]') ?? doc.body
  const result = root ? build(doc, collectBlocks(root, doc)) : { title: doc.title, items: [], ranges: [] }
  return 'error' in result || result.items.length ? result : noText('Nothing to read on this page.')
}

export function extractSelection(doc: Document): ReaderDoc | { error: ErrorInfo } {
  const sel = doc.getSelection()
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return noText('Select some text first.')
  const range = sel.getRangeAt(0)
  const c = range.commonAncestorContainer
  const result = build(doc, collectBlocks(c, doc, range))
  return 'error' in result || result.items.length ? result : noText('Select some text first.')
}

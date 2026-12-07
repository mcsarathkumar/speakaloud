import type { ErrorInfo, SentenceItem } from '../shared/types'
import { articleElements } from './article-root'
import { segmentText } from './segment'
import { isBaseSkipped, isBlockElement, isCitation, isClutter, referenceSectionNodes } from './skip-rules'

/** ranges[i] and blocks[i] belong to items[i]; a sentence has one Range per stretch between skipped elements. */
export interface ReaderDoc { title: string; items: SentenceItem[]; ranges: Range[][]; blocks: Element[] }
export interface ExtractOptions { skipClutter?: boolean } // default true

/** The elements text is grouped by: a text node belongs to its nearest one. */
export const BLOCKS = 'div, p, li, h1, h2, h3, h4, h5, h6, blockquote, figcaption, dt, dd, th, td'

/** A slice [from, to) of a text node that belongs to the readable text. `cut` changes after a skipped inline element. */
interface Piece { node: Text; from: number; to: number; cut: number }
interface Group { block: Element; pieces: Piece[] }

/** `element` skips an element and its subtree; `region` holds the nodes (also bare text) of skipped sections. */
interface Skip { element(el: Element): boolean; region?: Set<Node> }

/** Page mode leaves out citations, clutter and reference sections; a selection only citations and edit links. */
function skipRule(root: Node, mode: 'page' | 'selection', opts: ExtractOptions): Skip {
  if (opts.skipClutter === false) return { element: isBaseSkipped }
  if (mode === 'selection') return { element: (el) => isBaseSkipped(el) || isCitation(el) || el.matches('.mw-editsection') }
  return {
    element: (el) => isBaseSkipped(el) || isCitation(el) || isClutter(el),
    region: referenceSectionNodes(root as Element),
  }
}

const noText = (message: string): { error: ErrorInfo } => ({ error: { kind: 'no-text', message } })

/**
 * Collect readable text pieces under `root`, grouped by their innermost block.
 * Blocks are p, li, h1-h6, blockquote, figcaption, dd, td and also div (so div-only pages are not
 * silently empty). Nested blocks (<li><p>, <blockquote><p>, <div><div>) are never read twice: every
 * text node belongs only to its nearest block ancestor, so an outer block only keeps its own direct
 * text. <br> is a run boundary (like a skipped block element), so words are never joined across it and
 * br-separated lines become separate sentences. A skipped inline element does not end the run: it only starts a new
 * Range, so no Range covers it. Groups are in document order.
 */
function collectBlocks(root: Node, doc: Document, skip: Skip, within?: Range): Group[] {
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      if (skip.region?.has(n)) { gen++; return NodeFilter.FILTER_REJECT }
      if (n.nodeType !== 1) return NodeFilter.FILTER_ACCEPT
      if ((n as Element).localName === 'br') { gen++; return NodeFilter.FILTER_ACCEPT } // a line break ends the current run
      if (!skip.element(n as Element)) return NodeFilter.FILTER_ACCEPT
      if (isBlockElement(n as Element)) gen++ // a skipped block ends the run
      else cut++ // a skipped inline element: the sentence goes on, in another Range
      return NodeFilter.FILTER_REJECT
    },
  })
  // A group is a run of one block's text. `gen` bumps at every interruption that ends a sentence (<br>, skipped block,
  // or switching to another block); `cut` bumps where only the Range must break.
  let gen = 0
  let cut = 0
  let lastBlock: Element | undefined
  const out: Group[] = []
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
      out.push({ block, pieces: g.pieces })
    }
    g.pieces.push({ node, from, to, cut })
  }
  if (root.nodeType === 3) consider(root as Text)
  else for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeType === 3) consider(n as Text)
  return out
}

/** Map a [start, end) offset in the concatenated piece text to DOM Ranges, one per stretch without a skipped element. */
function toRanges(doc: Document, pieces: Piece[], start: number, end: number): Range[] {
  const ranges: Range[] = []
  let pos = 0
  let cut: number | undefined
  for (const p of pieces) {
    const len = p.to - p.from
    if (start < pos + len && end > pos) { // a boundary offset stays in the earlier node
      if (p.cut !== cut) {
        const range = doc.createRange()
        range.setStart(p.node, p.from + Math.max(0, start - pos))
        ranges.push(range)
        cut = p.cut
      }
      ranges[ranges.length - 1]!.setEnd(p.node, p.from + Math.min(len, end - pos))
    }
    pos += len
  }
  return ranges.filter((r) => /\S/.test(r.toString())) // only whitespace between two skipped elements: nothing to show
}

function build(doc: Document, groups: Group[]): ReaderDoc {
  const locale = doc.documentElement.lang || undefined
  const items: SentenceItem[] = []
  const ranges: Range[][] = []
  const blocks: Element[] = []
  let paragraph = 0
  for (const { block, pieces } of groups) {
    const raw = pieces.map((p) => p.node.data.slice(p.from, p.to)).join('')
    const segs = segmentText(raw, { locale })
    if (!segs.length) continue
    for (const s of segs) {
      items.push({ id: items.length, text: s.text, paragraph })
      ranges.push(toRanges(doc, pieces, s.start, s.end))
      blocks.push(block)
    }
    paragraph++
  }
  return { title: doc.title, items, ranges, blocks }
}

const textLength = (groups: Group[]) =>
  groups.reduce((sum, g) => sum + g.pieces.reduce((n, p) => n + p.node.data.slice(p.from, p.to).replace(/\s/g, '').length, 0), 0)

/**
 * `groups` of `root`, plus the page's first h1 when it sits outside `root` (a title above the <article>), in document
 * order. Not when the h1 is, or is inside, something skipped (a menu, a hidden banner, …).
 */
function withTitle(doc: Document, root: Element, groups: Group[], opts: ExtractOptions): Group[] {
  const title = doc.querySelector('h1')
  if (!title || root.contains(title)) return groups
  const skip = skipRule(title, 'page', opts)
  for (let el: Element | null = title; el && el !== doc.body; el = el.parentElement) {
    if (skip.element(el)) return groups
  }
  const own = collectBlocks(title, doc, skip)
  const first = title.compareDocumentPosition(root) & 4 // Node.DOCUMENT_POSITION_FOLLOWING: the root comes after it
  return first ? [...own, ...groups] : [...groups, ...own]
}

/**
 * Only the blocks that are, or hold, an element of the Readability article, and the page's first h1. All of them when
 * there is no article, or it would keep less than half of the text.
 */
function articleOnly(doc: Document, groups: Group[]): Group[] {
  const kept = articleElements(doc)
  if (!kept) return groups
  const holders = new Set<Element>()
  for (const element of kept) {
    for (let el: Element | null = element; el && !holders.has(el); el = el.parentElement) holders.add(el)
  }
  const title = doc.querySelector('h1')
  const first = groups.findIndex((g) => holders.has(g.block))
  // A standfirst (an h2 between the title and the body) often sits outside the block Readability picks.
  const lead = (g: Group, i: number) => i < first && /^h[2-6]$/.test(g.block.localName) && !!title && !!(title.compareDocumentPosition(g.block) & 4)
  const article = groups.filter((g, i) => holders.has(g.block) || title?.contains(g.block) || lead(g, i))
  return textLength(article) * 2 < textLength(groups) ? groups : article
}

/**
 * The page's <article> when exactly one is not inside another (comments often are), unless it stands beside the main
 * content (a teaser). Otherwise <main>, else the body: a page with several articles is read whole, and Readability
 * chooses what of it is content.
 */
function pageRoot(doc: Document): Element | null {
  const main = doc.querySelector('main, [role="main"]')
  const outer = [...doc.querySelectorAll('article')].filter((a) => !a.parentElement?.closest('article'))
  const only = outer.length === 1 ? outer[0]! : null
  const beside = !!only && !!main && /\S/.test(main.textContent ?? '') && !main.contains(only) && !only.contains(main)
  return (beside ? null : only) ?? main ?? doc.body
}

export function extractPage(doc: Document, opts: ExtractOptions = {}): ReaderDoc | { error: ErrorInfo } {
  const root = pageRoot(doc)
  let groups = root ? collectBlocks(root, doc, skipRule(root, 'page', opts)) : []
  if (root && groups.length) groups = withTitle(doc, root, groups, opts)
  if (opts.skipClutter !== false && groups.length) groups = articleOnly(doc, groups)
  const result = build(doc, groups)
  return result.items.length ? result : noText('Nothing to read on this page.')
}

/** The sentences of an element of a document the extension built itself (the EPUB reader's chapters). */
export function extractElement(root: Element): ReaderDoc {
  const doc = root.ownerDocument
  return build(doc, collectBlocks(root, doc, { element: (el) => isBaseSkipped(el) || isCitation(el) }))
}

export function extractSelection(doc: Document, opts: ExtractOptions = {}): ReaderDoc | { error: ErrorInfo } {
  const sel = doc.getSelection()
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return noText('Select some text first.')
  const range = sel.getRangeAt(0)
  const c = range.commonAncestorContainer
  const result = build(doc, collectBlocks(c, doc, skipRule(c, 'selection', opts), range))
  return result.items.length ? result : noText('Select some text first.')
}

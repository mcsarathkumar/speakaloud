// The reader view's shape: a read's sentences as paragraphs, inside the lists, list items and quotations the page has
// them in. One box per source element, so an item with several paragraphs stays one item and a nested list stays
// nested. The page is only looked at.
import type { ReaderDoc } from '../../text/extract'

export type Kind = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'caption' | 'p'
export interface Paragraph { kind: Kind; sentences: { index: number; text: string }[] }
export interface Box {
  tag: 'ul' | 'ol' | 'li' | 'blockquote'
  /** The page's element this stands for. */
  of: Element
  /** The number of an ordered list's item, as the page has it. */
  value?: number
  children: Section[]
}
export type Section = Box | Paragraph

const isList = (el: Element | null): boolean => el?.localName === 'ul' || el?.localName === 'ol'

const isShown = (el: Element): boolean =>
  !el.hasAttribute('hidden') && el.ownerDocument.defaultView?.getComputedStyle(el).display !== 'none'

/** The numbers an ordered list shows beside its items: from `start`, counting down when `reversed`, `value` restarts. */
function numbersOf(list: Element): Map<Element, number> {
  const items = [...list.children].filter((el) => el.localName === 'li' && isShown(el))
  const step = list.hasAttribute('reversed') ? -1 : 1
  const given = (el: Element, name: string): number | null => {
    const n = Number.parseInt(el.getAttribute(name) ?? '', 10)
    return Number.isNaN(n) ? null : n
  }
  let next = given(list, 'start') ?? (step < 0 ? items.length : 1)
  return new Map(items.map((item) => {
    const value = given(item, 'value') ?? next
    next = value + step
    return [item, value]
  }))
}

/** The lists, items and quotations around `block` (itself included), outermost first. */
function containers(block: Element, numbers: (list: Element) => Map<Element, number>): Omit<Box, 'children'>[] {
  const out: Omit<Box, 'children'>[] = []
  for (let el: Element | null = block; el; el = el.parentElement) {
    if (el.localName === 'blockquote') out.unshift({ tag: 'blockquote', of: el })
    if (el.localName !== 'li') continue
    const list: Element | null = el.parentElement
    const ordered = list?.localName === 'ol'
    out.unshift({ tag: 'li', of: el, value: ordered ? numbers(list!).get(el) : undefined })
    // An item outside any list still needs one around it.
    out.unshift({ tag: ordered ? 'ol' : 'ul', of: isList(list) ? list! : el })
  }
  return out
}

const kindOf = (block: Element): Kind =>
  /^h[1-6]$/.test(block.localName) ? (block.localName as Kind) : block.localName === 'figcaption' ? 'caption' : 'p'

const grouped = new WeakMap<ReaderDoc, Section[]>()

/** Computed once per document, so that unchanged paragraphs are recognised and not rendered again. */
export function sectionsOf(doc: ReaderDoc): Section[] {
  const known = grouped.get(doc)
  if (known) return known
  const lists = new Map<Element, Map<Element, number>>()
  const numbers = (list: Element) => lists.get(list) ?? lists.set(list, numbersOf(list)).get(list)!
  const out: Section[] = []
  let open: Box[] = [] // the boxes the last paragraph is in, outermost first
  let last: Paragraph | null = null
  let paragraph: number | null = null
  doc.items.forEach((item, index) => {
    if (item.paragraph !== paragraph) {
      paragraph = item.paragraph
      const block = doc.blocks[index]!
      const path = containers(block, numbers)
      let same = 0
      while (same < path.length && open[same]?.tag === path[same]!.tag && open[same]!.of === path[same]!.of) same++
      open = open.slice(0, same)
      for (const box of path.slice(same)) {
        const made: Box = { ...box, children: [] }
        ;(open.at(-1)?.children ?? out).push(made)
        open.push(made)
      }
      last = { kind: kindOf(block), sentences: [] }
      ;(open.at(-1)?.children ?? out).push(last)
    }
    last!.sentences.push({ index, text: item.text })
  })
  grouped.set(doc, out)
  return out
}

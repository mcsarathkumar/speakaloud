// Pure helpers behind the viewer's sentence hover and click-to-jump: the reverse map from a text-layer item
// (page, item index) to the sentence that reads it, the "plain click" test that keeps text selection, double-clicks
// and modified clicks from jumping, and where "Play" starts. No DOM, no chrome.*.
import type { ItemPart } from './text-offsets'

/** One sentence's page, the text-layer items it covers and the exact raw part of each (buildPdfItems' `spans`, pdf-items.ts). */
export interface SentenceSpan {
  page: number
  itemIndexes: number[]
  /** [from, to) in each item's raw text; absent: the whole items. */
  parts?: ItemPart[]
}

/** One sentence on one item: the whole item, or the raw characters [from, to). */
export interface ItemHit { sentence: number; from?: number; to?: number }

const key = (page: number, itemIndex: number): string => `${page}:${itemIndex}`

/**
 * `${page}:${itemIndex}` -> the sentences on that item, in sentence order. An item can hold several sentences (a line
 * with the end of one sentence and the start of the next is one item); `sentenceAt` picks the one at the pointer.
 */
export function buildSentenceIndex(spans: SentenceSpan[]): Map<string, ItemHit[]> {
  const index = new Map<string, ItemHit[]>()
  const add = (k: string, hit: ItemHit) => {
    const list = index.get(k)
    if (list) list.push(hit)
    else index.set(k, [hit])
  }
  for (let s = 0; s < spans.length; s++) {
    const { page, itemIndexes, parts } = spans[s]!
    if (parts) for (const p of parts) add(key(page, p.itemIndex), { sentence: s, from: p.from, to: p.to })
    else for (const item of itemIndexes) add(key(page, item), { sentence: s })
  }
  return index
}

/** How far raw offset `offset` is from a hit (0 inside it; its end counts as inside: the caret after its last char). */
const distance = (h: ItemHit, offset: number): number =>
  h.from === undefined || h.to === undefined ? 0 : offset < h.from ? h.from - offset : offset > h.to ? offset - h.to : 0

/**
 * The sentence on item (page, itemIndex) at raw character `offset` (a caret position from the pointer): the sentence
 * whose part holds it, else the nearest part (ties: the earlier sentence). Without an offset (no caret API, or the
 * caret is elsewhere) the EARLIEST sentence on the item, so the tint and the jump still agree.
 */
export function sentenceAt(index: Map<string, ItemHit[]>, page: number, itemIndex: number, offset?: number): number | undefined {
  const hits = index.get(key(page, itemIndex))
  if (!hits) return undefined
  if (offset === undefined) return hits[0]!.sentence
  const inside = hits.find((h) => h.from === undefined || h.to === undefined || (offset >= h.from && offset < h.to))
  if (inside) return inside.sentence
  let best = hits[0]!
  for (const h of hits) if (distance(h, offset) < distance(best, offset)) best = h
  return best.sentence
}

export interface ClickLike {
  button: number
  detail: number
  defaultPrevented: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
}

/**
 * A click that should jump: the primary button, no modifier (those open links, extend selections, ...), a single
 * click (detail 1: not the second click of a double-click, and not a keyboard-generated click), not handled by
 * someone else, and no text selected (a drag that selected text also ends in a click).
 */
export function isPlainClick(e: ClickLike, selection: { isCollapsed: boolean } | null): boolean {
  if (e.button !== 0 || e.detail !== 1 || e.defaultPrevented) return false
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return false
  return selection === null || selection.isCollapsed
}

/**
 * The first sentence on `page`; for a page without text (a scanned page between text pages), the first sentence
 * after it. 0 when there is none (past the last sentence, no sentences, or a bad page number).
 */
export function firstSentenceOnPage(spans: SentenceSpan[], page: number): number {
  for (let s = 0; s < spans.length; s++) if (spans[s]!.page >= page) return s
  return 0
}

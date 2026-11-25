// Pure helpers behind the viewer's sentence hover and click-to-jump: the reverse map from a text-layer item
// (page, item index) to the sentence that reads it, the "plain click" test that keeps text selection, double-clicks
// and modified clicks from jumping, and where "Play" starts. No DOM, no chrome.*.

/** One sentence's page and the text-layer items it covers (buildPdfItems' `spans`). */
export interface SentenceSpan {
  page: number
  itemIndexes: number[]
}

const key = (page: number, itemIndex: number): string => `${page}:${itemIndex}`

/**
 * `${page}:${itemIndex}` -> sentence index. An item can belong to several sentences (a line holding the end of one
 * sentence and the start of the next is one item): the EARLIEST sentence wins, so the tint and the jump on such an
 * item always pick the same sentence, whatever else is on the line.
 */
export function buildSentenceIndex(spans: SentenceSpan[]): Map<string, number> {
  const index = new Map<string, number>()
  for (let s = 0; s < spans.length; s++) {
    const { page, itemIndexes } = spans[s]!
    for (const item of itemIndexes) {
      const k = key(page, item)
      if (!index.has(k)) index.set(k, s)
    }
  }
  return index
}

export function sentenceAt(index: Map<string, number>, page: number, itemIndex: number): number | undefined {
  return index.get(key(page, itemIndex))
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

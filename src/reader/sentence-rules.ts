// Small rules both the readers and the web page layer use.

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
export function firstSentenceOnPage(spans: readonly { page: number }[], page: number): number {
  for (let s = 0; s < spans.length; s++) if (spans[s]!.page >= page) return s
  return 0
}

// Where listening is in a document, for both readers: saved as it moves (last-position.ts), shown again when the
// document is next opened, and where Play goes back to. Only listening moves it, never scrolling.
import { headerBottom } from '../pdf/page-scroll'
import { loadPosition, positionOf, savePosition, sentenceFor } from '../pdf/last-position'
import { firstSentenceOnPage, type SentenceSpan } from '../pdf/sentence-map'
import type { FollowScroll } from '../pdf/follow-scroll'

export interface PlaceDeps {
  spans(): readonly SentenceSpan[]
  /** Where sentence `index` begins on the page; undefined until that is rendered. */
  startOf(index: number): Element | undefined
  firstVisiblePage(top: number): number
  follow: Pick<FollowScroll, 'expectOwnScroll'>
}

export function createListeningPlace(deps: PlaceDeps) {
  /** Names the document in storage; null until it is open. */
  let id: string | null = null
  /** The sentence listening is at, or was when the document was last open. */
  let last: number | null = null
  const onScreen = (index: number): boolean => {
    const r = deps.startOf(index)?.getBoundingClientRect()
    return !!r && r.bottom > headerBottom() && r.top < window.innerHeight
  }
  return {
    remember(index: number): void {
      last = index
      const pos = positionOf(deps.spans(), index)
      if (id && pos) void savePosition(id, pos)
    },

    /**
     * Play (and Alt+A) goes back to where listening was while that is on screen (but not to the document's very last
     * sentence, where a finished read stops); else it starts at the first sentence of the first page in view.
     */
    startIndex(): number {
      const spans = deps.spans()
      if (last !== null && last < spans.length - 1 && onScreen(last)) return last
      return firstSentenceOnPage([...spans], deps.firstVisiblePage(headerBottom()))
    },

    /**
     * The document `documentId` is ready: returns the sentence to show, if any. A sentence of a read this tab already
     * has (reported while the document was loading) comes before the stored place.
     */
    async open(documentId: string): Promise<number | null> {
      id = documentId
      const stored = await loadPosition(documentId)
      last ??= stored && sentenceFor(deps.spans(), stored)
      return last
    },

    /** Puts sentence `index` on screen at once, not smoothly: Auto-Play looks at the screen straight after. */
    reveal(index: number): void {
      deps.follow.expectOwnScroll()
      deps.startOf(index)?.scrollIntoView({ block: 'center', behavior: 'instant' })
    },
  }
}

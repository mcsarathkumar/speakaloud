// The marking of the sentence being read: its ranges and text, the band over the page, and the estimated word, which is
// also what the reader view marks (so the word's clock runs whether or not the page is drawn on).
import type { createBands } from './bands'
import type { ReadState } from './read-state'
import type { WordSpan } from '../reader-view/reader-view'
import { createWordClock, subRanges } from '../../highlight/dom-words'

export interface HighlightDeps {
  win: Window
  host: Element
  bands: ReturnType<typeof createBands>
  state: ReadState
  /** The layer is shown and the highlight setting is on. */
  enabled(): boolean
  /** And the page itself is to be marked: not while the reader view covers it. */
  onPage(): boolean
  /** The word moved. */
  onWord(): void
}

export function createHighlight({ win, host, bands, state, ...deps }: HighlightDeps) {
  let word: WordSpan | null = null
  const ranges = (): Range[] => (state.current === null ? [] : (state.read?.ranges[state.current] ?? []))
  const text = (): string | undefined => (state.current === null ? undefined : state.read?.items[state.current]?.text)
  const drawWord = (): void => {
    bands.draw('word', word && deps.onPage() ? subRanges(ranges(), text() ?? '', word.from, word.to) : [])
  }
  const clock = createWordClock({
    now: () => Date.now(),
    // The loop ends once the host has left the page (a stale script, or the page dropped it).
    raf: (cb) => win.requestAnimationFrame(() => { if (host.isConnected) cb() }),
    cancelRaf: (id) => win.cancelAnimationFrame(id),
    draw: (next) => {
      const moved = next?.from !== word?.from || next?.to !== word?.to
      if (moved) word = next
      drawWord()
      if (moved) deps.onWord()
    },
  })
  return {
    ranges,
    text,
    word: (): WordSpan | null => word,
    updateWord: (): void => clock.update(
      { enabled: deps.enabled(), index: state.current, status: state.status, timing: state.timing, text: text() }),
    /** The bands where the text now is. */
    draw(): void {
      bands.draw('reading', deps.onPage() ? ranges() : [])
      drawWord()
    },
  }
}

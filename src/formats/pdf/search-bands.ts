// Search in the file, on the pages: finds the matches once per query (search.ts, over the paragraphs, never rendering a
// page for it) and draws them as bands on the pages that have a text layer: the current match in one layer, the others in
// another. A page that gets its text layer later (it scrolls near) or a zoom redraws its matches through PdfPages.onLayout.
// Moving to a match scrolls it to the middle as the user's own scroll (follow-scroll pauses if the reading leaves the
// view) and never touches playback.
import type { FollowScroll } from '../../reader/follow-scroll'
import type { PdfPages } from './pdf-pages'
import type { PdfParagraph } from './pdf-text'
import { findMatches, nearestMatch, type Match } from '../../reader/search'
import { clearBands, setPageBands, bandParts, type BandPart } from '../../reader/sentence-bands'
import { headerBottom } from '../../reader/page-scroll'
import { sentenceParts } from './text-offsets'

/** What the bar shows: `current` is 1-based, 0 when there is no match. */
export interface SearchState { count: number; current: number }

export class PdfSearch {
  private matches: Match[] = []
  private at = -1
  /** Indexes into `matches`, per page. */
  private byPage = new Map<number, number[]>()
  private seq = 0

  constructor(
    private root: HTMLElement,
    private pages: PdfPages,
    private paras: readonly PdfParagraph[],
    private follow: Pick<FollowScroll, 'userScroll'>,
    /** The page of the sentence being read, or null when nothing is. */
    private readingPage: () => number | null,
  ) {
    pages.onLayout = (num) => (num === undefined ? [...this.byPage.keys()] : [num]).forEach((n) => this.drawPage(n))
  }

  /** Looks for `query`: draws the matches on the pages that have a text layer and goes to the one nearest the reading. */
  search(query: string): SearchState {
    this.erase()
    this.matches = findMatches(this.paras, query)
    this.matches.forEach((m, i) => this.byPage.set(m.page, [...(this.byPage.get(m.page) ?? []), i]))
    if (!this.matches.length) return this.state()
    this.at = nearestMatch(this.matches, this.readingPage() ?? this.pages.firstVisiblePage(headerBottom()))
    this.drawAll()
    void this.reveal()
    return this.state()
  }

  /** The next (1) or previous (-1) match, wrapping round. */
  step(dir: 1 | -1): SearchState {
    const n = this.matches.length
    if (!n) return this.state()
    const before = this.matches[this.at]!.page
    this.at = (this.at + dir + n) % n
    const after = this.matches[this.at]!.page
    if (before !== after) this.drawPage(before)
    this.drawPage(after)
    void this.reveal()
    return this.state()
  }

  /** Removes every highlight and forgets the search. */
  close(): void {
    this.erase()
  }

  private state(): SearchState {
    return { count: this.matches.length, current: this.matches.length ? this.at + 1 : 0 }
  }

  private erase(): void {
    this.seq++
    this.matches = []
    this.at = -1
    this.byPage.clear()
    clearBands(this.root, 'search')
    clearBands(this.root, 'search-current')
  }

  private drawAll(): void {
    for (const num of this.byPage.keys()) this.drawPage(num)
  }

  /** Draws page `num`'s matches, if its text layer is there (otherwise it is drawn when it is). */
  private drawPage(num: number): void {
    const indexes = this.byPage.get(num)
    const divs = this.pages.textDivsOf(num)
    const el = this.root.querySelector<HTMLElement>(`.os-page[data-page="${num}"]`)
    if (!indexes || !divs || !el) return // no search, or nothing to draw here: no layers are added to the page
    const others: BandPart[][] = []
    const current: BandPart[][] = []
    for (const i of indexes) {
      const m = this.matches[i]!
      const ranges = this.paras[m.para]?.ranges
      if (!ranges) continue
      const parts = sentenceParts(ranges, m.start, m.end)
      const group = bandParts({ page: m.page, itemIndexes: parts.map((p) => p.itemIndex), parts }, divs)
      ;(i === this.at ? current : others).push(group)
    }
    setPageBands(el, [['search', others], ['search-current', current]])
  }

  /** Scrolls the current match to the middle of the window, drawing its page first when it has no text layer yet. */
  private async reveal(): Promise<void> {
    const seq = ++this.seq
    const match = this.matches[this.at]
    if (!match) return
    await this.pages.ensureRendered(match.page).catch(() => [])
    if (seq !== this.seq) return // another match, another query or Close came first
    const band = this.root.querySelector(`.os-page[data-page="${match.page}"] .os-bands--search-current .os-band`)
    if (!band) return
    this.follow.userScroll()
    band.scrollIntoView({ block: 'center', behavior: 'instant' })
  }
}

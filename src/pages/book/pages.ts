// The book viewer's sections: the reading highlight, go to chapter, and the text size.
import type { FollowScroll } from '../../highlight/follow-scroll'
import { headerBottom, PageTracker, resizeInPlace } from '../../reader/page-scroll'
import { setBand, type BandPart } from '../../highlight/sentence-bands'
import type { Zoom } from '../../reader/zoom'
import type { Settings } from '../../shared/settings'
import type { BookSentences } from './sentences'

export class BookPages {
  private zoom: Zoom = 'fit'
  private reading: number | null = null
  private word: BandPart[] = []
  private readonly resizeListeners = new Set<() => void>()
  private tracker = new PageTracker(() => this.container.children)
  private frame: number | null = null

  constructor(private container: HTMLElement, private book: BookSentences, private follow: FollowScroll) {
    // Window size, text size, pictures arriving: the words move, so the bands are drawn again.
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(() => {
        this.frame ??= requestAnimationFrame(() => {
          this.frame = null
          this.redraw()
        })
      }).observe(container)
    }
  }

  get pageCount(): number {
    return this.container.children.length
  }

  private chapter(num: number): HTMLElement | undefined {
    return this.container.children[num - 1] as HTMLElement | undefined
  }

  onPageInView(cb: (page: number) => void): () => void {
    return this.tracker.subscribe(cb)
  }

  goToPage(num: number): void {
    const page = Math.min(Math.max(1, num), this.pageCount)
    this.follow.userScroll()
    this.chapter(page)?.scrollIntoView({ block: 'start', behavior: 'instant' })
    this.tracker.pin(page)
  }

  /** Scrolls to the element the book calls `anchor` in chapter `num` (the chapter's start without one). */
  goTo(num: number, anchor: string | null): void {
    const el = anchor ? this.chapter(num)?.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(anchor)}"]`) : null
    if (!el) return this.goToPage(num)
    this.follow.userScroll()
    el.scrollIntoView({ block: 'start', behavior: 'instant' })
  }

  /** The first chapter (number) showing below `top`; 1 when none does. */
  firstVisiblePage(top: number): number {
    const i = [...this.container.children].findIndex((el) => {
      const r = el.getBoundingClientRect()
      return r.bottom > top && r.top < window.innerHeight
    })
    return Math.max(0, i) + 1
  }

  /** The text size, as a percentage; "fit" is the normal size. */
  percentOf(): number {
    return this.zoom === 'fit' ? 100 : this.zoom
  }

  onResize(cb: () => void): () => void {
    this.resizeListeners.add(cb)
    return () => void this.resizeListeners.delete(cb)
  }

  setZoom(zoom: Zoom): void {
    this.zoom = zoom
    const anchor = this.chapter(this.firstVisiblePage(headerBottom()))
    if (!anchor) return
    const reading = this.reading === null ? undefined : this.book.elementsOf(this.reading)[0]
    resizeInPlace(anchor, reading, this.follow, () => this.container.style.setProperty('--zoom', String(this.percentOf() / 100)))
    this.redraw()
    for (const cb of this.resizeListeners) cb()
  }

  private redraw(): void {
    this.book.relayout() // clears the hover tint and moves search matches
    if (this.reading !== null) setBand(this.container, 'reading', this.book.partsOf(this.reading), this.reading)
    if (this.word.length) setBand(this.container, 'word', this.word, this.reading ?? undefined)
  }

  clearWord(): void {
    this.word = []
    setBand(this.container, 'word', [])
  }

  clear(): void {
    this.reading = null
    this.clearWord()
    setBand(this.container, 'reading', [])
  }

  highlight(index: number, s: Settings, follow: boolean): void {
    if (this.reading !== index) this.clearWord()
    this.reading = s.highlight ? index : null
    setBand(this.container, 'reading', s.highlight ? this.book.partsOf(index) : [], index)
    const first = this.book.elementsOf(index)[0]
    if (!first || !s.highlight || !s.followScroll || !follow || this.follow.paused) return
    const r = first.getBoundingClientRect()
    if (r.top < window.innerHeight * 0.25 || r.bottom > window.innerHeight * 0.75) this.follow.scrollIntoView(first)
  }

  highlightWord(index: number, from: number, to: number): void {
    this.word = this.book.partsWithin(index, from, to)
    setBand(this.container, 'word', this.word, index)
  }
}

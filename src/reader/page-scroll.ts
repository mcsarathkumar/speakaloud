// Where the PDF viewer is scrolled, in pages: which page is in view (for the header's page field), and keeping a place
// in a page where it is while the pages change size (zoom).
import type { FollowScroll } from '../highlight/follow-scroll'

/** The fixed header's bottom edge (its height before it is rendered). */
export function headerBottom(): number {
  return document.querySelector('.rd-header')?.getBoundingClientRect().bottom ?? 48
}

/**
 * The page (1-based) in view among `pages` (in document order): the first one with at least half of itself, or a third
 * of the room under the header, still below the header.
 */
function pageInView(pages: ArrayLike<Element>): number {
  const top = headerBottom()
  const third = (window.innerHeight - top) / 3
  let lo = 0
  let hi = pages.length - 1
  while (lo < hi) { // pages are stacked, so a long document needs only a few measurements
    const mid = (lo + hi) >> 1
    const r = pages[mid]!.getBoundingClientRect()
    if (r.bottom - top > Math.min(r.height / 2, third)) hi = mid
    else lo = mid + 1
  }
  return lo + 1
}

/** Tells subscribers the page in view as the window scrolls. */
export class PageTracker {
  private subs = new Set<(page: number) => void>()
  private last = 0
  /** The page just jumped to, named until the window moves again: near the end it cannot reach the top. */
  private pinned: { page: number; y: number } | null = null
  private frame: number | null = null

  constructor(private pages: () => ArrayLike<Element>) {}

  private onScroll = (): void => {
    this.frame ??= requestAnimationFrame(() => {
      this.frame = null
      this.refresh()
    })
  }

  /** Calls `cb` with the page in view now and whenever it changes; returns the unsubscribe. */
  subscribe(cb: (page: number) => void): () => void {
    if (this.subs.size === 0) window.addEventListener('scroll', this.onScroll, { passive: true })
    this.subs.add(cb)
    this.last = this.current()
    cb(this.last)
    return () => {
      this.subs.delete(cb)
      if (this.subs.size === 0) window.removeEventListener('scroll', this.onScroll)
    }
  }

  private current(): number {
    if (this.pinned && this.pinned.y !== window.scrollY) this.pinned = null
    return this.pinned?.page ?? pageInView(this.pages())
  }

  /** The window was just scrolled to show `page`. */
  pin(page: number): void {
    this.pinned = { page, y: window.scrollY }
    this.refresh()
  }

  refresh(): void {
    const page = this.current()
    if (page === this.last) return
    this.last = page
    for (const cb of [...this.subs]) cb(page)
  }
}

/**
 * Runs `resize` (the pages change size) keeping what is just under the header in `anchor` there; a page starting below
 * the header keeps its distance from it. `reading`, the start of the sentence being read, stays on screen if it was
 * (unless the user scrolled away from it).
 */
export function resizeInPlace(anchor: Element, reading: Element | undefined, follow: FollowScroll, resize: () => void): void {
  const top = headerBottom()
  const before = anchor.getBoundingClientRect()
  const into = top - before.top
  const r = reading?.getBoundingClientRect()
  const seen = !!r && r.bottom > top && r.top < window.innerHeight
  follow.expectOwnScroll()
  resize()
  const after = anchor.getBoundingClientRect()
  const y = into > 0 && before.height ? top - (into / before.height) * after.height : before.top
  window.scrollBy({ top: after.top - y, behavior: 'instant' })
  if (!reading || !seen || follow.paused) return
  const now = reading.getBoundingClientRect()
  // Not under the header, nor down where the player is. Instant, like the scroll above: a smooth one after it would be
  // taken for the user's once the first scroll's scrollend ended our window.
  if (now.top >= top && now.bottom <= window.innerHeight * 0.8) return
  follow.expectOwnScroll()
  reading.scrollIntoView({ block: 'center', behavior: 'instant' })
}

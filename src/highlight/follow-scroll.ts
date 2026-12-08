// Follow-scroll with a pause for the user. The viewer keeps the sentence being read in view (settings.followScroll),
// but never fights the user for the scroll position:
//   - A user scroll (wheel, touch, scroll keys, or a scroll event that is not ours: the scroll bar) marks
//     `userScrolled`. Our own scrollIntoView never does: scroll events from it are ignored until its scrollend, or
//     until PROGRAMMATIC_MS pass without one.
//   - At each new sentence, `next()` says whether to scroll it into view: yes, unless the user scrolled AND the
//     reading is out of view (the shell's IntersectionObserver reports that through setInView). While the reading is
//     still in view after a user scroll, following goes on and the mark is cleared: the user is still with it.
//   - Paused, the shell shows "Scroll to listening". That button, a click-to-jump, Play, Resume, Previous/Next
//     (RESUMES_FOLLOWING), or the user scrolling back to the reading (it comes into view) resumes following.

import { claimsKey, isKeyOwner } from '../shared/keys'

/** Playback commands from the reader's own controls that also resume following (the user moved the reading). */
export const RESUMES_FOLLOWING: ReadonlySet<string> = new Set(['cmd/resume', 'cmd/prev', 'cmd/next', 'cmd/prev-paragraph', 'cmd/next-paragraph'])

/** How long scroll events after our own scrollIntoView (with no scrollend yet) are taken to be ours. */
export const PROGRAMMATIC_MS = 1000

const SCROLL_KEYS = new Set([' ', 'Spacebar', 'PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'])

export class FollowScroll {
  private manual = false
  private inView_ = true
  private programmaticUntil = -Infinity
  private subs = new Set<() => void>()

  constructor(
    private win: Window = window,
    private now: () => number = () => performance.now(),
  ) {}

  /** A user scroll since the last resume (or since following last caught up with the reading). */
  get userScrolled(): boolean {
    return this.manual
  }

  /** The sentence being read is in the viewport, as last reported by setInView. */
  get inView(): boolean {
    return this.inView_
  }

  /** Paused: the user scrolled the reading out of view. */
  get paused(): boolean {
    return this.manual && !this.inView_
  }

  /** Listens for user scrolling; returns the cleanup. */
  attach(): () => void {
    const w = this.win
    // The thumbnails panel scrolls itself (its scroll events reach this capturing listener too): not the document.
    const inPanel = (e: Event): boolean => e.target instanceof Element && e.target.closest('.rd-thumbs') !== null
    const user = (e?: Event): void => {
      if (!e || !inPanel(e)) this.setManual(true)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (inPanel(e)) return
      if (!SCROLL_KEYS.has(e.key)) return
      // Keys typed in a control that owns them scroll nothing of ours, and a claimed Space (the play/pause shortcut) or
      // one already prevented (the shortcut hook ran first) does not scroll at all: none of them is the user scrolling.
      if (isKeyOwner(e.target) || claimsKey(e) || e.defaultPrevented) return
      user()
    }
    const onScroll = (e: Event): void => {
      if (inPanel(e)) return
      const t = this.now()
      if (t < this.programmaticUntil) {
        this.programmaticUntil = t + PROGRAMMATIC_MS // our (smooth) scroll is still going
        return
      }
      user(e)
    }
    const onScrollEnd = (): void => {
      this.programmaticUntil = -Infinity
    }
    const opts = { capture: true, passive: true }
    w.addEventListener('wheel', user, opts)
    w.addEventListener('touchmove', user, opts)
    w.addEventListener('keydown', onKey, true)
    w.addEventListener('scroll', onScroll, opts)
    w.addEventListener('scrollend', onScrollEnd, opts)
    return () => {
      w.removeEventListener('wheel', user, opts)
      w.removeEventListener('touchmove', user, opts)
      w.removeEventListener('keydown', onKey, true)
      w.removeEventListener('scroll', onScroll, opts)
      w.removeEventListener('scrollend', onScrollEnd, opts)
    }
  }

  /** Playback moved to a new sentence: true when the viewer should keep it in view. */
  next(): boolean {
    if (this.paused) return false
    this.setManual(false)
    return true
  }

  /** Whether the sentence being read is in the viewport (false when its page has no text layer yet). */
  setInView(v: boolean): void {
    if (v === this.inView_) return
    this.inView_ = v
    this.notify()
  }

  /** Follow again (Scroll to listening, click-to-jump, Play). */
  resume(): void {
    this.setManual(false)
  }

  /** The viewer is about to move the page itself: the scroll events that follow are not the user's. */
  expectOwnScroll(): void {
    this.programmaticUntil = this.now() + PROGRAMMATIC_MS
  }

  /** The user asked to go somewhere (go to page): their scroll, even while one of ours is still running. */
  userScroll(): void {
    this.programmaticUntil = -Infinity
    this.setManual(true)
  }

  /** Our own scroll: centres `el`, instantly when the user prefers reduced motion; never counts as the user's. */
  scrollIntoView(el: Pick<Element, 'scrollIntoView'>): void {
    const reduce = typeof this.win.matchMedia === 'function' && this.win.matchMedia('(prefers-reduced-motion: reduce)').matches
    this.expectOwnScroll()
    el.scrollIntoView({ block: 'center', behavior: reduce ? 'instant' : 'smooth' })
  }

  subscribe(cb: () => void): () => void {
    this.subs.add(cb)
    return () => void this.subs.delete(cb)
  }

  private setManual(v: boolean): void {
    if (v === this.manual) return
    this.manual = v
    this.notify()
  }

  private notify(): void {
    for (const cb of [...this.subs]) cb()
  }
}

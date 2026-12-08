// Keeping the sentence being read on screen, with FollowScroll deciding when the user has taken over.
import type { FollowScroll } from '../../highlight/follow-scroll'
import { liveRanges, rectsOf } from './bands'

export function createSentenceFollow(win: Window, follow: FollowScroll, ranges: () => Range[]) {
  /** Where the sentence being read is on screen; null without one that has a layout. */
  const extent = (): { top: number; bottom: number } | null => {
    const rects = rectsOf(ranges())
    return rects.length ? { top: Math.min(...rects.map((r) => r.top)), bottom: Math.max(...rects.map((r) => r.bottom)) } : null
  }

  /** Centres the sentence being read: by its element, or by the window when that is too tall to say where it is. */
  const scrollTo = (): void => {
    const el = liveRanges(ranges())[0]?.startContainer.parentElement
    const e = extent()
    if (!el || !e) return
    const vh = win.innerHeight
    if (el.getBoundingClientRect().height <= vh * 0.6) follow.scrollIntoView(el)
    else follow.scrollIntoView({ scrollIntoView: (o) => win.scrollBy({ top: (e.top + e.bottom) / 2 - vh / 2, behavior: (o as ScrollIntoViewOptions).behavior }) })
  }

  return {
    extent,
    scrollTo,
    measureInView(): void {
      const e = extent()
      follow.setInView(!e || (e.bottom > 0 && e.top < win.innerHeight))
    },
    /** A new sentence: keep it in the comfortable middle of the window, unless the user scrolled away. */
    keep(): void {
      if (!follow.next()) return
      const e = extent()
      if (e && (e.top < win.innerHeight * 0.2 || e.bottom > win.innerHeight * 0.8)) scrollTo()
    },
  }
}

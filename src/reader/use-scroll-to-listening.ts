// "Scroll to listening" for the reader shell: watches the first text-layer span of the sentence being read with an
// IntersectionObserver (viewport root, below the fixed header), re-attached when the sentence changes or when a
// page's text layer is built; a sentence whose page has no text layer yet counts as out of view. The button shows
// while reading (playing, paused or loading) with the sentence out of view AND either the user scrolled it away
// (follow-scroll paused, see follow-scroll.ts) or the viewer is not following (follow-scroll or the highlight off).
// While the viewer follows on its own, a sentence briefly out of view (its page still rendering, a smooth scroll on
// its way) does not flash the button.
import { useEffect, useState } from 'preact/hooks'
import type { FollowScroll } from '../highlight/follow-scroll'
import type { ReadingTargets } from '../highlight/sentence-pointer'

/** The fixed header's height: a sentence under it is not in view. */
const HEADER_PX = 48

export interface ScrollToListeningOptions {
  follow: FollowScroll
  targets: ReadingTargets | null | undefined
  /** The pages container (its `[data-page]` children), for a sentence whose page has no text layer yet. */
  pages: HTMLElement | null | undefined
  /** The sentence being read. */
  index: number
  /** Playing, paused or loading. */
  reading: boolean
  /** The viewer scrolls to each sentence by itself (settings.followScroll and settings.highlight). */
  autoFollow: boolean
}

export function useScrollToListening(o: ScrollToListeningOptions): {
  visible: boolean
  /** Where the sentence is from the viewport. */
  direction: 'up' | 'down'
  scrollToListening(): void
} {
  const { follow, targets, index, reading } = o
  const [, setTick] = useState(0)
  const [layers, setLayers] = useState(0)
  const [direction, setDirection] = useState<'up' | 'down'>('down')

  useEffect(() => follow.attach(), [follow])
  useEffect(() => follow.subscribe(() => setTick((n) => n + 1)), [follow])
  useEffect(() => targets?.onChange(() => setLayers((n) => n + 1)), [targets])

  useEffect(() => {
    if (!reading) {
      follow.setInView(true)
      return
    }
    const el = targets?.elementsOf(index)[0]
    if (!el) {
      follow.setInView(false) // its page is not rendered yet
      const page = targets?.pageOf(index)
      const pageEl = page === undefined ? null : o.pages?.querySelector(`[data-page="${page}"]`)
      setDirection(pageEl && pageEl.getBoundingClientRect().bottom <= HEADER_PX ? 'up' : 'down')
      return
    }
    if (typeof IntersectionObserver !== 'function') return
    const io = new IntersectionObserver(
      (entries) => {
        const last = entries[entries.length - 1]
        if (!last) return
        if (!last.isIntersecting) setDirection(last.boundingClientRect.bottom <= (last.rootBounds?.top ?? HEADER_PX) ? 'up' : 'down')
        follow.setInView(last.isIntersecting)
      },
      { rootMargin: `-${HEADER_PX}px 0px 0px 0px` },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [follow, targets, index, reading, layers])

  const visible = reading && !follow.inView && (follow.userScrolled || !o.autoFollow)
  const scrollToListening = (): void => {
    follow.resume()
    const el = targets?.elementsOf(index)[0]
    const page = targets?.pageOf(index)
    const target = el ?? (page === undefined ? null : o.pages?.querySelector<HTMLElement>(`[data-page="${page}"]`))
    if (target) follow.scrollIntoView(target)
  }
  return { visible, direction, scrollToListening }
}

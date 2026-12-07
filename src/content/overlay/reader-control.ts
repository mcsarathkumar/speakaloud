// Opening and closing the reader view, following the reading inside it, and keeping the page behind still while it is
// open: only by listeners on the window, removed on close, so nothing of the page is changed. Focus moves into the view
// and back, and the page's handlers are not given the keys typed meanwhile.
import { FollowScroll } from '../../reader/follow-scroll'
import { isPlainClick } from '../../formats/pdf/sentence-map'
import { CLICK_DELAY_MS } from '../../reader/sentence-pointer'
import type { ReaderDoc } from '../../text/extract'
import { isTrusted } from './is-trusted'

export interface ReaderControlDeps {
  win: Window
  host: HTMLElement
  shadow: ShadowRoot
  /** A click on a sentence reads it (the click-to-listen setting). */
  clickable(): boolean
  /** The settings ask for following. */
  following(): boolean
  onPick(doc: ReaderDoc, index: number): void
  /** Opened or closed: draw everything again, before returning. */
  onChange(): void
  /** The "scroll to listening" state may have changed: render the controls. */
  onFollowState(): void
}

const SCROLL_KEYS = new Set([' ', 'PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])
/** The sentence being read is kept between these shares of the view's height. */
const COMFORT = { top: 0.2, bottom: 0.8 }

export function createReaderControl(deps: ReaderControlDeps) {
  const { win, host, shadow } = deps
  const doc = win.document
  let open = false
  let follow: FollowScroll | null = null
  let detach: (() => void) | null = null
  let pending: ReturnType<typeof setTimeout> | null = null
  let page = { left: 0, top: 0 } // where the page was scrolled to

  const scroller = (): HTMLElement | null => shadow.querySelector<HTMLElement>('.os-reader')
  const currentEl = (): Element | null => scroller()?.querySelector('[data-current]') ?? null
  const cancelPick = (): void => {
    if (pending !== null) clearTimeout(pending)
    pending = null
  }

  /** Where the sentence being read is, against the view's own box. */
  function extent(): { top: number; bottom: number; from: number; to: number; height: number } | null {
    const el = currentEl()
    const view = scroller()
    if (!el || !view) return null
    const r = el.getBoundingClientRect()
    const v = view.getBoundingClientRect()
    return { top: r.top, bottom: r.bottom, from: v.top, to: v.bottom, height: v.height }
  }
  function measure(): void {
    const e = extent()
    follow?.setInView(!e || (e.bottom > e.from && e.top < e.to))
  }
  /** Scrolls the view only, never the page (Element.scrollIntoView would also scroll what is around it). */
  function centre(behaviour?: ScrollBehavior): void {
    const e = extent()
    const view = scroller()
    if (!e || !view || !follow) return
    const by = (e.top + e.bottom) / 2 - (e.from + e.height / 2)
    follow.scrollIntoView({
      scrollIntoView: (o) => view.scrollBy({ top: by, behavior: behaviour ?? (o as ScrollIntoViewOptions).behavior }),
    })
  }

  function focus(): void {
    scroller()?.focus({ preventScroll: true })
  }

  function trapFocus(back: boolean): void {
    const stops = [...shadow.querySelectorAll<HTMLButtonElement>('.os-root button:not([disabled])')]
    if (!stops.length) return
    const at = stops.indexOf(shadow.activeElement as HTMLButtonElement)
    const next = at < 0 ? (back ? stops.length - 1 : 0) : (at + (back ? -1 : 1) + stops.length) % stops.length
    stops[next]!.focus()
  }

  /** Lets go of the window and the view, and draws nothing. */
  function release(): void {
    open = false
    cancelPick()
    detach?.()
    detach = null
    follow = null
  }
  /**
   * Our host has left the page: nothing may stay held back. A newer script may have removed it, and then this one is
   * dead and must put nothing back; a live layer draws itself again when it returns (host.tsx).
   */
  function gone(): boolean {
    if (host.isConnected) return false
    release()
    return true
  }

  /** Window, capture phase: ahead of the page's document and element handlers, which then never see the key. */
  function onKey(e: Event): void {
    if (!isTrusted(e) || gone()) return
    e.stopPropagation()
    const key = e as KeyboardEvent
    if (key.type !== 'keydown' || key.isComposing) return
    if (key.key === 'Escape') {
      key.preventDefault()
      // The key's release is ours too.
      win.addEventListener('keyup', (up) => { if ((up as KeyboardEvent).key === 'Escape') up.stopPropagation() }, { capture: true, once: true })
      close()
    } else if (key.key === 'Tab') {
      key.preventDefault()
      trapFocus(key.shiftKey)
    } else if (SCROLL_KEYS.has(key.key)) {
      // With focus outside the view (a rail button, say) these would scroll the page. Space still presses a button.
      const path = key.composedPath()
      const view = scroller()
      const pressing = key.key === ' ' && (path[0] as Element).localName === 'button'
      if (!pressing && !(view && path.includes(view))) key.preventDefault()
    }
  }
  /** The wheel and touch scroll the view (or a rail too tall for the window), never the page behind. */
  function onWheel(e: Event): void {
    if ((e as WheelEvent).ctrlKey || gone()) return // ctrl: zoom
    const view = scroller()
    const ours = e.composedPath().some((n) => n === view ||
      ((n as Element).classList?.contains('os-rail') && (n as Element).scrollHeight > (n as Element).clientHeight))
    if (!ours) e.preventDefault()
  }

  function listen(view: HTMLElement): () => void {
    // FollowScroll listens to "a window": here the view, whose scroll events never leave the shadow root.
    follow = new FollowScroll({
      addEventListener: view.addEventListener.bind(view),
      removeEventListener: view.removeEventListener.bind(view),
      matchMedia: typeof win.matchMedia === 'function' ? win.matchMedia.bind(win) : undefined,
    } as unknown as Window)
    const stopFollow = follow.attach()
    const stopState = follow.subscribe(deps.onFollowState)
    const passive = { passive: true }
    view.addEventListener('scroll', measure, passive)
    view.addEventListener('pointerdown', cancelPick, passive)
    const keys = ['keydown', 'keypress', 'keyup']
    for (const type of keys) win.addEventListener(type, onKey, true)
    const still = { capture: true, passive: false }
    win.addEventListener('wheel', onWheel, still)
    win.addEventListener('touchmove', onWheel, still)
    return () => {
      stopFollow()
      stopState()
      view.removeEventListener('scroll', measure)
      view.removeEventListener('pointerdown', cancelPick)
      for (const type of keys) win.removeEventListener(type, onKey, true)
      win.removeEventListener('wheel', onWheel, still)
      win.removeEventListener('touchmove', onWheel, still)
    }
  }

  function show(): void {
    page = { left: win.scrollX, top: win.scrollY }
    open = true
    deps.onChange()
    const view = scroller()
    if (!view) return
    detach = listen(view)
    focus()
    centre('instant')
  }

  /** `restore`: put the page's scroll position and the focus back (not when the page itself is being left). */
  function close(restore = true): void {
    if (!open) return
    release()
    // Before drawing again: the page's bands are measured where the page now is.
    if (restore && (win.scrollX !== page.left || win.scrollY !== page.top)) win.scrollTo({ ...page, behavior: 'instant' })
    deps.onChange()
    if (!restore) return
    const back = shadow.querySelector<HTMLElement>('button[aria-label="Reader view"]') ?? shadow.querySelector<HTMLElement>('.os-rail-toggle')
    back?.focus({ preventScroll: true })
  }

  return {
    isOpen: (): boolean => open,
    toggle: (): void => (open ? close() : show()),
    close,
    /** Back to the view, after a control that had the focus has gone. Nothing while closed. */
    focus,
    /** A click on a sentence of `shown`; it waits, so that a double click selects a word instead. */
    pick(shown: ReaderDoc, index: number, e: MouseEvent): void {
      if (!isTrusted(e)) return
      cancelPick()
      const selection = (shadow as ShadowRoot & { getSelection?(): Selection | null }).getSelection?.bind(shadow) ?? (() => win.getSelection())
      if (!deps.clickable() || !isPlainClick(e, selection())) return
      pending = setTimeout(() => {
        pending = null
        if (selection()?.isCollapsed ?? true) deps.onPick(shown, index)
      }, CLICK_DELAY_MS)
    },
    /** A new sentence has been drawn: keep it comfortably on screen, unless the user scrolled away. */
    sentence(): void {
      if (!open || !follow) return
      const e = extent()
      if (e && deps.following() && follow.next() &&
        (e.top < e.from + e.height * COMFORT.top || e.bottom > e.from + e.height * COMFORT.bottom)) centre()
      measure()
    },
    /** Follow again (Play, Previous, Next, a jump). */
    resume(): void {
      follow?.resume()
    },
    /** "Scroll to listening". */
    scrollToCurrent(): void {
      follow?.resume()
      focus()
      centre()
    },
    /** Which way the sentence being read is, while the user has scrolled it away; else null. */
    away(): 'up' | 'down' | null {
      const e = follow?.paused && deps.following() ? extent() : null
      return e ? (e.top < e.from ? 'up' : 'down') : null
    },
  }
}

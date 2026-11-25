// Sentence hover tint and click-to-jump over the PDF text layer. SentenceTargets maps text-layer spans to the
// sentence they belong to (a WeakMap filled as each page's text layer is built, plus the pure reverse index of
// sentence-map.ts); attachSentencePointer adds ONE delegated pointermove/pointerleave/click listener set to the pages
// container (plus a window scroll listener that re-hit-tests the hover under a still pointer). Pages whose text layer
// is not built yet simply have no mapped spans.
import { setBand } from './sentence-bands'
import { buildSentenceIndex, isPlainClick, sentenceAt, type SentenceSpan } from './sentence-map'

export const HOVER_CLASS = 'os-hover'
/**
 * A plain click waits this long before jumping, so the first click of a double-click (which selects a word) is
 * cancelled by the second one instead of jumping. macOS lets users set a longer double-click interval than this; a
 * slower double-click still cannot jump once it has selected a word (the selection is checked again when the timer
 * fires), but it can jump if the second click comes after the timer.
 */
export const CLICK_DELAY_MS = 300

export class SentenceTargets {
  private items = new WeakMap<HTMLElement, { page: number; item: number }>()
  private pages = new Map<number, HTMLElement[]>()
  private spans: SentenceSpan[] = []
  private index = new Map<string, number>()
  private subs = new Set<() => void>()

  /** The sentences' pages and items (known once the whole PDF's text is extracted). */
  setSpans(spans: SentenceSpan[]): void {
    this.spans = spans
    this.index = buildSentenceIndex(spans)
    this.changed()
  }

  /** Page `page`'s text-layer spans: span i is text item i (marked content is excluded). */
  register(page: number, divs: HTMLElement[]): void {
    this.pages.set(page, divs)
    divs.forEach((el, item) => this.items.set(el, { page, item }))
    this.changed()
  }

  /** Calls `cb` whenever spans are set or a page's text layer is registered; returns the unsubscribe. */
  onChange(cb: () => void): () => void {
    this.subs.add(cb)
    return () => void this.subs.delete(cb)
  }

  private changed(): void {
    for (const cb of [...this.subs]) cb()
  }

  /** The sentence read by the text-layer span `target`, if it is one. */
  sentenceOf(target: EventTarget | null): number | undefined {
    if (!(target instanceof HTMLElement)) return undefined
    const at = this.items.get(target)
    return at ? sentenceAt(this.index, at.page, at.item) : undefined
  }

  /** The page sentence `index` is on (undefined for an unknown sentence). */
  pageOf(index: number): number | undefined {
    return this.spans[index]?.page
  }

  /** The rendered spans of sentence `index` (none while its page has no text layer). */
  elementsOf(index: number): HTMLElement[] {
    const span = this.spans[index]
    const divs = span && this.pages.get(span.page)
    if (!span || !divs) return []
    return span.itemIndexes.map((i) => divs[i]).filter((el): el is HTMLElement => !!el)
  }
}

export interface PointerOptions {
  /** A plain click on sentence `index` (after CLICK_DELAY_MS, if not cancelled). */
  onSentenceClick(index: number): void
  clickDelayMs?: number
  win?: Window
}

/** Wires hover and click on `container`; returns a cleanup that removes the listeners and the tint. */
export function attachSentencePointer(container: HTMLElement, targets: SentenceTargets, o: PointerOptions): () => void {
  const win = o.win ?? window
  const delay = o.clickDelayMs ?? CLICK_DELAY_MS
  let hovered: number | undefined
  let lit: HTMLElement[] = []
  let lastTarget: EventTarget | null = null
  /** The pointer's last position over the container; null once it left. */
  let point: { x: number; y: number } | null = null
  let frame: number | null = null
  let pending: ReturnType<typeof setTimeout> | null = null

  const setHover = (index: number | undefined): void => {
    if (index === hovered) return // unchanged: no DOM work
    for (const el of lit) el.classList.remove(HOVER_CLASS)
    hovered = index
    lit = index === undefined ? [] : targets.elementsOf(index)
    for (const el of lit) el.classList.add(HOVER_CLASS)
    setBand(container, 'hover', lit)
  }
  const schedule = (): void => {
    if (frame !== null) return // one hit test per animation frame
    frame = win.requestAnimationFrame(() => {
      frame = null
      setHover(targets.sentenceOf(lastTarget))
    })
  }
  const onMove = (e: MouseEvent): void => {
    lastTarget = e.target
    point = { x: e.clientX, y: e.clientY }
    schedule()
  }
  /** The page moved under a still pointer: hit-test again where it is, so the tint never stays on a stale sentence. */
  const onScroll = (): void => {
    if (point === null) return
    const at = point
    if (frame !== null) return
    frame = win.requestAnimationFrame(() => {
      frame = null
      const el = win.document.elementFromPoint(at.x, at.y)
      lastTarget = el && container.contains(el) ? el : null
      setHover(targets.sentenceOf(lastTarget))
    })
  }
  const onLeave = (): void => {
    if (frame !== null) win.cancelAnimationFrame(frame)
    frame = null
    lastTarget = null
    point = null
    setHover(undefined)
  }
  const cancel = (): void => {
    if (pending !== null) clearTimeout(pending)
    pending = null
  }
  const selectionCollapsed = (): boolean => {
    const sel = win.getSelection()
    return sel === null || sel.isCollapsed
  }
  const onClick = (e: MouseEvent): void => {
    cancel()
    if (!isPlainClick(e, win.getSelection())) return
    if (e.target instanceof Element && e.target.closest('a')) return
    const index = targets.sentenceOf(e.target)
    if (index === undefined) return
    if (delay <= 0) {
      o.onSentenceClick(index)
      return
    }
    pending = setTimeout(() => {
      pending = null
      if (selectionCollapsed()) o.onSentenceClick(index) // a double-click has selected a word since: no jump
    }, delay)
  }

  container.addEventListener('pointermove', onMove)
  container.addEventListener('pointerleave', onLeave)
  container.addEventListener('click', onClick)
  container.addEventListener('dblclick', cancel)
  win.addEventListener('scroll', onScroll, { passive: true, capture: true })
  return () => {
    win.removeEventListener('scroll', onScroll, { capture: true })
    container.removeEventListener('pointermove', onMove)
    container.removeEventListener('pointerleave', onLeave)
    container.removeEventListener('click', onClick)
    container.removeEventListener('dblclick', cancel)
    cancel()
    onLeave()
  }
}

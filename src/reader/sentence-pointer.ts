// Sentence hover tint and click-to-jump over the PDF text layer. SentenceTargets maps text-layer spans to the
// sentences they hold (a WeakMap filled as each page's text layer is built, plus the pure reverse index of
// sentence-map.ts); the sentence under the pointer is the one holding the CHARACTER under it (a caret position from
// the point), so on a line shared by two sentences each half hovers and jumps to its own sentence. attachSentencePointer
// adds ONE delegated pointermove/pointerleave/click listener set to the pages container (plus a window scroll listener
// that re-hit-tests the hover under a still pointer). Pages whose text layer is not built yet have no mapped spans.
import { bandParts, setBand, type BandPart } from './sentence-bands'
import { buildSentenceIndex, isPlainClick, sentenceAt, type ItemHit, type SentenceSpan } from '../formats/pdf/sentence-map'

export const HOVER_CLASS = 'os-hover'
/**
 * A plain click waits this long before jumping, so the first click of a double-click (which selects a word) is
 * cancelled by the second one instead of jumping. macOS lets users set a longer double-click interval than this; a
 * slower double-click still cannot jump once it has selected a word (the selection is checked again when the timer
 * fires), but it can jump if the second click comes after the timer.
 */
export const CLICK_DELAY_MS = 300

/** What the reader shell needs to find sentences on the pages: the PDF's text layer, or a book's own spans. */
export type ReadingTargets = Pick<SentenceTargets, 'onChange' | 'sentenceOf' | 'elementsOf' | 'partsOf' | 'pageOf'>

export class SentenceTargets {
  private items = new WeakMap<HTMLElement, { page: number; item: number }>()
  private pages = new Map<number, HTMLElement[]>()
  private spans: SentenceSpan[] = []
  private index = new Map<string, ItemHit[]>()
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

  /** The text layers changed size (zoom): what was measured on them is stale. */
  relayout(): void {
    this.changed()
  }

  /** Calls `cb` whenever spans are set, a page's text layer is registered or the pages are resized. */
  onChange(cb: () => void): () => void {
    this.subs.add(cb)
    return () => void this.subs.delete(cb)
  }

  private changed(): void {
    for (const cb of [...this.subs]) cb()
  }

  /**
   * The sentence read by the text-layer span `target`, if it is one: the one holding raw character `offset` of the
   * span's text (a caret position), or the span's earliest sentence without an offset.
   */
  sentenceOf(target: EventTarget | null, offset?: number): number | undefined {
    if (!(target instanceof HTMLElement)) return undefined
    const at = this.items.get(target)
    return at ? sentenceAt(this.index, at.page, at.item, offset) : undefined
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

  /** The exact parts of sentence `index` to draw (none while its page has no text layer). */
  partsOf(index: number): BandPart[] {
    const span = this.spans[index]
    const divs = span && this.pages.get(span.page)
    return span && divs ? bandParts(span, divs) : []
  }
}

interface CaretDoc {
  caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
  caretRangeFromPoint?: (x: number, y: number) => Range | null
}

/**
 * The raw character offset under (x, y) in the text node of span `el`, from the caret position at that point
 * (caretPositionFromPoint, else caretRangeFromPoint); undefined when neither API exists or the caret is not in `el`.
 */
export function caretOffsetIn(doc: Document, el: Element, x: number, y: number): number | undefined {
  const d = doc as unknown as CaretDoc
  let node: Node | null = null
  let offset = 0
  if (typeof d.caretPositionFromPoint === 'function') {
    const pos = d.caretPositionFromPoint.call(doc, x, y)
    if (pos) ({ offsetNode: node, offset } = pos)
  } else if (typeof d.caretRangeFromPoint === 'function') {
    const range = d.caretRangeFromPoint.call(doc, x, y)
    if (range) {
      node = range.startContainer
      offset = range.startOffset
    }
  }
  return node && node.nodeType === Node.TEXT_NODE && node.parentNode === el ? offset : undefined
}

export interface PointerOptions {
  /** A plain click on sentence `index` (after CLICK_DELAY_MS, if not cancelled). */
  onSentenceClick(index: number): void
  clickDelayMs?: number
  win?: Window
}

/** Wires hover and click on `container`; returns a cleanup that removes the listeners and the tint. */
export function attachSentencePointer(container: HTMLElement, targets: ReadingTargets, o: PointerOptions): () => void {
  const win = o.win ?? window
  const delay = o.clickDelayMs ?? CLICK_DELAY_MS
  let hovered: number | undefined
  let lit: HTMLElement[] = []
  let lastTarget: EventTarget | null = null
  /** The pointer's last position over the container; null once it left. */
  let point: { x: number; y: number } | null = null
  /** The page scrolled under the pointer since the last frame: find the element under it again. */
  let rehit = false
  let frame: number | null = null
  let pending: ReturnType<typeof setTimeout> | null = null

  /** The sentence at the character under (x, y) of span `target` (its earliest sentence without a caret). */
  const resolve = (target: EventTarget | null, x: number, y: number): number | undefined =>
    targets.sentenceOf(target, target instanceof Element ? caretOffsetIn(win.document, target, x, y) : undefined)

  const setHover = (index: number | undefined): void => {
    if (index === hovered) return // unchanged: no DOM work
    for (const el of lit) el.classList.remove(HOVER_CLASS)
    hovered = index
    lit = index === undefined ? [] : targets.elementsOf(index)
    for (const el of lit) el.classList.add(HOVER_CLASS)
    setBand(container, 'hover', index === undefined ? [] : targets.partsOf(index), index)
  }
  /** One hit test per animation frame, at the pointer's position when the frame runs (never a stale one). */
  const schedule = (): void => {
    if (frame !== null) return
    frame = win.requestAnimationFrame(() => {
      frame = null
      const at = point
      if (at === null) return
      if (rehit) {
        rehit = false
        const el = win.document.elementFromPoint(at.x, at.y)
        lastTarget = el && container.contains(el) ? el : null
      }
      setHover(resolve(lastTarget, at.x, at.y))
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
    rehit = true
    schedule()
  }
  const onLeave = (): void => {
    if (frame !== null) win.cancelAnimationFrame(frame)
    frame = null
    lastTarget = null
    point = null
    rehit = false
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
    const index = resolve(e.target, e.clientX, e.clientY) // the same sentence the hover shows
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
  /** New spans or a new text layer: the cached sentence is stale; resolve the pointer again. */
  const offTargets = targets.onChange(() => {
    const was = hovered
    hovered = undefined
    if (was !== undefined) {
      for (const el of lit) el.classList.remove(HOVER_CLASS)
      lit = []
      setBand(container, 'hover', [])
    }
    if (point !== null) schedule()
  })
  return () => {
    offTargets()
    win.removeEventListener('scroll', onScroll, { capture: true })
    container.removeEventListener('pointermove', onMove)
    container.removeEventListener('pointerleave', onLeave)
    container.removeEventListener('click', onClick)
    container.removeEventListener('dblclick', cancel)
    cancel()
    onLeave()
  }
}

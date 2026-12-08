// Sentence hover tint and click-to-jump. The sentence under the pointer is the one holding the CHARACTER under it (a
// caret position from the point), so on a line shared by two sentences each half hovers and jumps to its own.
// attachSentencePointer adds ONE delegated pointermove/pointerleave/click listener set to the pages container (plus a
// window scroll listener that re-hit-tests the hover under a still pointer). Which element holds which sentence is the
// viewer's business (ReadingTargets).
import { setBand, type BandPart } from './sentence-bands'
import { isPlainClick } from './sentence-rules'

export const HOVER_CLASS = 'os-hover'
/**
 * A plain click waits this long before jumping, so the first click of a double-click (which selects a word) is
 * cancelled by the second one instead of jumping. macOS lets users set a longer double-click interval than this; a
 * slower double-click still cannot jump once it has selected a word (the selection is checked again when the timer
 * fires), but it can jump if the second click comes after the timer.
 */
export const CLICK_DELAY_MS = 300

/** What the reader needs to find sentences on its pages: the PDF's text layer, or a book's own spans. */
export interface ReadingTargets {
  /** Calls `cb` whenever the sentences' elements change or move; returns the unsubscribe. */
  onChange(cb: () => void): () => void
  /** The sentence read by element `target`; `offset` is the character of its text under the pointer. */
  sentenceOf(target: EventTarget | null, offset?: number): number | undefined
  elementsOf(index: number): HTMLElement[]
  partsOf(index: number): BandPart[]
  pageOf(index: number): number | undefined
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

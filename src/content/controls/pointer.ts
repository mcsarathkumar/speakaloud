// The pointer over the page itself: which sentence is under it, and when a click is a "read from here". It only
// listens, on the window: it never prevents a default or stops an event, so the page behaves as without it.
import { CLICK_DELAY_MS } from '../../highlight/sentence-pointer'
import { isPlainClick } from '../../highlight/sentence-rules'
import type { ReaderDoc } from '../../text/extract'
import { isOwnHost } from '../../text/skip-rules'
import { rectsOf } from '../reading/bands'
import { isTrusted } from '../is-trusted'

/** A click in one of these belongs to the page. */
const INTERACTIVE = 'a, button, input, select, textarea, summary, label, video, audio, [contenteditable], ' +
  '[role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="switch"], ' +
  '[role="option"]'
/** How far outside a text box the point may be: between the letters' box and the line's edge. */
const SLACK_X = 2
const SLACK_Y = 4

interface CaretDoc {
  caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
  caretRangeFromPoint?: (x: number, y: number) => Range | null
}

function caretAt(doc: Document, x: number, y: number): { node: Node; offset: number } | null {
  const d = doc as unknown as CaretDoc
  if (typeof d.caretPositionFromPoint === 'function') {
    const pos = d.caretPositionFromPoint.call(doc, x, y)
    return pos ? { node: pos.offsetNode, offset: pos.offset } : null
  }
  const range = d.caretRangeFromPoint?.call(doc, x, y)
  return range ? { node: range.startContainer, offset: range.startOffset } : null
}

/**
 * The item whose text is under (x, y). The caret position says which sentence, its boxes that the point really is on
 * it (a caret is also found for a point in the margin beside or below the text).
 */
export function itemAtPoint(doc: ReaderDoc, x: number, y: number, win: Window): number | null {
  const caret = caretAt(win.document, x, y)
  if (!caret) return null
  const under = (r: Range): boolean =>
    r.startContainer.isConnected && r.isPointInRange(caret.node, caret.offset) &&
    rectsOf([r]).some((b) => x >= b.left - SLACK_X && x <= b.right + SLACK_X && y >= b.top - SLACK_Y && y <= b.bottom + SLACK_Y)
  const index = doc.ranges.findIndex((ranges, i) => doc.blocks[i]!.contains(caret.node) && ranges.some(under))
  return index < 0 ? null : index
}

/** Where the pointer is. */
export interface PagePoint {
  target: Element | null
  x: number
  y: number
  /** Over one of our own hosts. */
  own: boolean
  /** Over a link, a control or editable text. */
  interactive: boolean
  /** The elements under the pointer with an onclick attribute. */
  handlers: Element[]
}

/**
 * An onclick on the sentence's block or inside it makes the click the page's. One further out (a wrapper around the
 * article, an empty one on <body> as a touch workaround) does not, or nothing in it could be clicked to read.
 */
export const pageHandles = (point: PagePoint, block: Element): boolean => point.handlers.some((el) => block.contains(el))

export interface PointerDeps {
  /** The loaded read while click-to-listen applies, else null. */
  clickable(): ReaderDoc | null
  onJump(index: number): void
  /** Once per frame while the pointer moves or the page scrolls under it; null when it left the window. */
  onPoint(point: PagePoint | null): void
}

const describe = (path: EventTarget[], x: number, y: number): PagePoint => {
  const elements = path.filter((n): n is Element => (n as Node).nodeType === 1)
  return {
    target: elements[0] ?? null, x, y,
    own: elements.some(isOwnHost),
    interactive: elements.some((el) => el.matches(INTERACTIVE)),
    handlers: elements.filter((el) => el.hasAttribute('onclick')),
  }
}

/** Wires the listeners; `cancel` drops a jump still waiting, `detach` removes everything. */
export function attachPointer(win: Window, deps: PointerDeps): { cancel(): void; detach(): void } {
  let last: PagePoint | null = null
  let scrolled = false // the page moved under a still pointer: find what is there now
  let frame: number | null = null
  let pending: ReturnType<typeof setTimeout> | null = null

  const cancel = (): void => {
    if (pending !== null) clearTimeout(pending)
    pending = null
  }
  const schedule = (): void => {
    if (frame !== null) return
    frame = win.requestAnimationFrame(() => {
      frame = null
      if (!last) return
      if (scrolled) {
        scrolled = false
        const el = win.document.elementFromPoint?.(last.x, last.y)
        if (el) {
          const path: Element[] = []
          for (let n: Element | null = el; n; n = n.parentElement) path.push(n)
          last = describe(path, last.x, last.y)
        }
      }
      deps.onPoint(last)
    })
  }
  const onMove = (e: Event): void => {
    const { clientX, clientY } = e as PointerEvent
    last = describe(e.composedPath(), clientX, clientY)
    schedule()
  }
  const onScroll = (): void => {
    if (!last) return
    scrolled = true
    schedule()
  }
  const onOut = (e: Event): void => {
    if ((e as MouseEvent).relatedTarget !== null) return // still in the window
    if (frame !== null) win.cancelAnimationFrame(frame)
    frame = null
    last = null
    deps.onPoint(null)
  }
  const onClick = (e: Event): void => {
    if (!isTrusted(e)) return // page script: no jump, and the user's waiting one stays
    cancel() // a second click within the delay: neither jumps
    const click = e as MouseEvent
    if (!isPlainClick(click, win.getSelection())) return
    const path = click.composedPath() // as the click happened: the page may have removed the target since
    const at = describe(path, click.clientX, click.clientY)
    if (at.own || at.interactive) return
    const doc = deps.clickable()
    const index = doc && itemAtPoint(doc, at.x, at.y, win)
    // The text must be what was clicked, not what a page handler uncovered by removing a menu or an overlay.
    if (index === null || !path.includes(doc!.blocks[index]!) || pageHandles(at, doc!.blocks[index]!)) return
    pending = setTimeout(() => {
      pending = null
      // Since the click: the page may have prevented it later, text got selected, or the read ended or changed.
      if (!click.defaultPrevented && (win.getSelection()?.isCollapsed ?? true) && deps.clickable() === doc) deps.onJump(index)
    }, CLICK_DELAY_MS)
  }

  const capture = { capture: true, passive: true }
  win.addEventListener('pointermove', onMove, capture)
  win.addEventListener('pointerdown', cancel, capture)
  win.addEventListener('mouseout', onOut, capture)
  win.addEventListener('scroll', onScroll, capture)
  win.addEventListener('click', onClick) // bubble phase: after the page's own handlers
  return {
    cancel,
    detach() {
      win.removeEventListener('pointermove', onMove, capture)
      win.removeEventListener('pointerdown', cancel, capture)
      win.removeEventListener('mouseout', onOut, capture)
      win.removeEventListener('scroll', onScroll, capture)
      win.removeEventListener('click', onClick)
      cancel()
      if (frame !== null) win.cancelAnimationFrame(frame)
      frame = null
      last = null
    },
  }
}

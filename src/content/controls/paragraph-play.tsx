// "Play from this paragraph": a round button beside the first line of the paragraph under the pointer.
import type { JSX } from 'preact'
import { BLOCKS, type ReaderDoc } from '../../text/extract'
import { Icon } from '../../ui/kit/icons'
import { rectsOf } from '../reading/bands'
import { byUser } from '../by-user'
import type { PagePoint } from './pointer'

const SIZE = 28
const GAP = 6
/** A list item's bullet or number hangs left of its text. */
const MARKER = 18
const EDGE = 2
/** Boxes ending within this of the lowest one are on the last line. */
const SLACK = 4

/** A paragraph by what stays the same across extractions: its block, and which of the block's paragraphs it is. */
export interface Paragraph { block: Element; nth: number }

/** The first item of each of `block`'s paragraphs (a <div> of <br>-separated lines has several). */
function starts(doc: ReaderDoc, block: Element): number[] {
  return doc.items.flatMap((item, i) =>
    doc.blocks[i] === block && (i === 0 || doc.items[i - 1]!.paragraph !== item.paragraph) ? [i] : [])
}

/** The item a paragraph starts at in `doc`, or null when `doc` does not read it. */
export const firstItem = (doc: ReaderDoc, p: Paragraph): number | null => starts(doc, p.block)[p.nth] ?? null

/** The paragraph of `doc` under the pointer: in the block `target`'s text belongs to, the one at height `y`. */
export function paragraphAt(doc: ReaderDoc, target: Element | null, y: number): Paragraph | null {
  const block = target?.closest(BLOCKS)
  if (!block) return null
  const first = starts(doc, block)
  if (!first.length) return null
  let nth = 0
  first.forEach((index, i) => {
    const line = rectsOf(doc.ranges[index] ?? [])[0]
    if (line && line.top <= y) nth = i
  })
  return { block, nth }
}

const centred = (line: { top: number; bottom: number }): number => (line.top + line.bottom - SIZE) / 2

/** After the end of the paragraph's last line (citation markers and all), if the block has room for the button there. */
function afterLastLine(doc: ReaderDoc, p: Paragraph, win: Window): { left: number; top: number } | null {
  const own = starts(doc, p.block)
  const start = doc.ranges[own[p.nth]!]?.[0]
  if (!start) return null
  const range = win.document.createRange()
  range.setStart(start.startContainer, start.startOffset)
  const next = own[p.nth + 1] === undefined ? undefined : doc.ranges[own[p.nth + 1]!]?.[0]
  if (next) range.setEnd(next.startContainer, next.startOffset)
  else range.setEnd(p.block, p.block.childNodes.length)
  const rects = rectsOf([range])
  const bottom = Math.max(...rects.map((r) => r.bottom))
  const line = rects.filter((r) => r.bottom > bottom - SLACK)
  if (!line.length) return null
  const left = Math.max(...line.map((r) => r.right)) + GAP
  const fits = left + SIZE <= Math.min(win.innerWidth - EDGE, p.block.getBoundingClientRect().right)
  const last = line.at(-1)!
  return fits && last.bottom > 0 && last.top < win.innerHeight ? { left, top: centred(last) } : null
}

/**
 * Left of the paragraph's first line. With no room there (a narrow window), after the end of its last line instead:
 * the button is always inside the viewport and never on text. Null when neither is on screen and free.
 */
export function playPosition(doc: ReaderDoc, p: Paragraph, win: Window): { left: number; top: number } | null {
  const index = firstItem(doc, p)
  const line = index === null ? undefined : rectsOf(doc.ranges[index] ?? [])[0]
  if (!line) return null
  const style = win.getComputedStyle(p.block)
  const marker = style.display === 'list-item' && style.listStyleType !== 'none' ? MARKER : 0
  const left = line.left - marker - GAP - SIZE
  if (left < EDGE) return afterLastLine(doc, p, win)
  if (line.bottom <= 0 || line.top >= win.innerHeight) return null
  return { left, top: Math.min(Math.max(centred(line), EDGE), win.innerHeight - SIZE - EDGE) }
}

/** The paragraph the button belongs to, following the pointer. */
export function createParagraphHover(win: Window) {
  let at: Paragraph | null = null

  /** On the way to the button, or beside the lines: in the rectangle around the block and the button. */
  const near = (doc: ReaderDoc, p: Paragraph, x: number, y: number): boolean => {
    const box = p.block.getBoundingClientRect()
    const button = playPosition(doc, p, win)
    if (!button) return false
    return x >= Math.min(box.left, button.left) - GAP && x <= Math.max(box.right, button.left + SIZE) + GAP &&
      y >= Math.min(box.top, button.top) - GAP && y <= Math.max(box.bottom, button.top + SIZE) + GAP
  }

  return {
    get at(): Paragraph | null {
      return at
    },
    /** True when the paragraph changed. */
    move(doc: ReaderDoc | null, point: PagePoint | null): boolean {
      if (point?.own) return false
      const before = at
      const found = doc && point ? paragraphAt(doc, point.target, point.y) : null
      if (found) at = found
      else if (!(at && doc && point && near(doc, at, point.x, point.y))) at = null
      return before?.block !== at?.block || before?.nth !== at?.nth
    },
    clear(): void {
      at = null
    },
  }
}

export function ParagraphPlay(p: { left: number; top: number; onClick(): void }): JSX.Element {
  return (
    <button
      type="button" class="os-para-play" aria-label="Play from this paragraph" title="Play from this paragraph"
      style={{ left: `${p.left}px`, top: `${p.top}px` }} onClick={byUser(p.onClick)}
    >
      <Icon name="play" size={14} />
    </button>
  )
}

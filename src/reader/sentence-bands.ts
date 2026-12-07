// Sentence bands: the hover tint and the reading band drawn as ONE padded box per text line, in a layer per page
// between the canvas and the text layer (viewer.css blends it with the canvas, so the printed text stays crisp).
// A band covers exactly the sentence's characters: each part of a text-layer span is measured with a DOM Range over
// the span's text node (text-offsets.ts gives the offsets), so a band starts at the sentence's first word and ends
// after its last character, mid-line, even when two sentences share a line. The text-layer spans keep their os-hover /
// os-reading classes (tests and the follow-scroll target use them); only the drawing lives here. The estimated current
// word (use-word-highlight.ts) is a third layer above the reading band, redrawn on its own as the word moves. Search
// matches (search-bands.ts) are two more, drawn one page at a time (setPageBands).
import type { SentenceSpan } from '../formats/pdf/sentence-map'

export interface Box { left: number; top: number; right: number; bottom: number }
export type BandKind = 'hover' | 'reading' | 'word' | 'search' | 'search-current'

/** Padding around a line's text, in CSS pixels. */
export const BAND_PAD_X = 4
export const BAND_PAD_Y = 3
/** The word box's padding: smaller, so it sits inside the reading band (whose lines can meet halfway). */
export const WORD_PAD_X = 2
export const WORD_PAD_Y = 1

// Drawing order, bottom first: the hover tint, the reading band, the search matches (the current one above the others), the word.
const KINDS: BandKind[] = ['hover', 'reading', 'search', 'search-current', 'word']

/** A text-layer span, or the characters [from, to) of its text node. */
export interface BandPart { el: HTMLElement; from?: number; to?: number }

/** Sentence `span`'s band parts over its page's text-layer spans `divs` (span i = item i); missing spans are skipped. */
export function bandParts(span: SentenceSpan, divs: readonly HTMLElement[]): BandPart[] {
  const parts = span.parts ?? span.itemIndexes.map((itemIndex) => ({ itemIndex, from: undefined, to: undefined }))
  const out: BandPart[] = []
  for (const p of parts) {
    const el = divs[p.itemIndex]
    if (el) out.push(p.from === undefined ? { el } : { el, from: p.from, to: p.to })
  }
  return out
}

const boxOf = (r: { left: number; top: number; right: number; bottom: number }): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })

/**
 * The client boxes of a part: a Range over [from, to) of the span's text node, or the whole span when there are no
 * offsets, the span has no text node, the offsets do not fit it, or the Range has no rects (no layout).
 */
export function partRects(part: BandPart): Box[] {
  const whole = (): Box[] => [boxOf(part.el.getBoundingClientRect())]
  const { from, to } = part
  if (from === undefined || to === undefined) return whole()
  const node = part.el.firstChild
  if (!node || node.nodeType !== Node.TEXT_NODE) return whole()
  const len = (node as Text).length
  if (!(from >= 0 && to <= len && from < to)) return whole()
  const range = part.el.ownerDocument.createRange()
  range.setStart(node, from)
  range.setEnd(node, to)
  const rects = typeof range.getClientRects === 'function' ? [...range.getClientRects()].map(boxOf).filter((b) => b.right > b.left && b.bottom > b.top) : []
  return rects.length ? rects : whole()
}

/**
 * One box per text line: boxes whose vertical extents overlap by at least half the smaller height are on the same
 * line (a superscript joins its line). Each line's union box is padded; two neighbouring lines whose padding would
 * overlap meet halfway between their text instead (no double tint). Empty boxes are ignored. Sorted top to bottom.
 */
export function lineBoxes(boxes: Box[], padX = BAND_PAD_X, padY = BAND_PAD_Y): Box[] {
  const lines: Box[] = []
  const sorted = boxes.filter((b) => b.right > b.left && b.bottom > b.top).sort((a, b) => a.top - b.top || a.left - b.left)
  for (const b of sorted) {
    const line = lines.find((l) => Math.min(l.bottom, b.bottom) - Math.max(l.top, b.top) >= 0.5 * Math.min(l.bottom - l.top, b.bottom - b.top))
    if (line) {
      line.left = Math.min(line.left, b.left)
      line.top = Math.min(line.top, b.top)
      line.right = Math.max(line.right, b.right)
      line.bottom = Math.max(line.bottom, b.bottom)
    } else {
      lines.push({ ...b })
    }
  }
  lines.sort((a, b) => a.top - b.top)
  const out = lines.map((l) => ({ left: l.left - padX, top: l.top - padY, right: l.right + padX, bottom: l.bottom + padY }))
  for (let i = 1; i < out.length; i++) {
    const above = lines[i - 1]!
    const below = lines[i]!
    if (below.top >= above.bottom && out[i]!.top < out[i - 1]!.bottom) {
      const mid = (above.bottom + below.top) / 2
      out[i - 1]!.bottom = mid
      out[i]!.top = mid
    }
  }
  return out
}

interface Shown { parts: BandPart[]; sentence: number | undefined }
/** What each pages container shows, per kind. */
const state = new WeakMap<ParentNode, Record<'hover' | 'reading', Shown>>()

/**
 * Shows `parts` as the `kind` band of sentence `sentence` in the pages container `root` (an empty list clears it).
 * While the hovered sentence is the one being read there is no hover box: the reading band wins. Hover and reading are
 * both redrawn on a change of either (a sentence is a few parts); a word redraws only the word layer.
 */
export function setBand(root: ParentNode, kind: BandKind, parts: BandPart[], sentence?: number): void {
  if (kind !== 'hover' && kind !== 'reading') return draw(root, kind, parts)
  const none: Shown = { parts: [], sentence: undefined }
  const s = state.get(root) ?? { hover: none, reading: none }
  s[kind] = { parts, sentence }
  state.set(root, s)
  const sameSentence = s.hover.sentence !== undefined && s.hover.sentence === s.reading.sentence && s.reading.parts.length > 0
  draw(root, 'reading', s.reading.parts)
  draw(root, 'hover', sameSentence ? [] : s.hover.parts)
}

function draw(root: ParentNode, kind: BandKind, parts: BandPart[]): void {
  clearBands(root, kind)
  const byPage = new Map<HTMLElement, Box[]>()
  for (const part of parts) {
    const pageEl = part.el.closest<HTMLElement>('.os-page')
    if (!pageEl) continue
    const list = byPage.get(pageEl) ?? []
    list.push(...partRects(part))
    byPage.set(pageEl, list)
  }
  for (const [pageEl, boxes] of byPage) addBands(pageEl, kind, kind === 'word' ? lineBoxes(boxes, WORD_PAD_X, WORD_PAD_Y) : lineBoxes(boxes))
}

/** Empties the `kind` layer of every page under `root`. */
export function clearBands(root: ParentNode, kind: BandKind): void {
  for (const layer of root.querySelectorAll(`.os-bands--${kind}`)) layer.replaceChildren()
}

/**
 * Replaces page `pageEl`'s layers of the given kinds, each with one box set per group (a search match each, so two
 * matches on a line stay two boxes), padded like the word box. Other pages keep theirs. All the measuring (the parts'
 * rects and the page origin, once) comes before the first change to the DOM, so many matches cost one layout.
 */
export function setPageBands(pageEl: HTMLElement, sets: [BandKind, BandPart[][]][]): void {
  const measured = sets.map(([kind, groups]) => [kind, groups.flatMap((g) => lineBoxes(g.flatMap(partRects), WORD_PAD_X, WORD_PAD_Y))] as const)
  const origin = pageEl.getBoundingClientRect()
  for (const [kind, boxes] of measured) layerOf(pageEl, kind).replaceChildren(...boxes.map((b) => bandEl(b, origin)))
}

function addBands(pageEl: HTMLElement, kind: BandKind, boxes: Box[]): void {
  const origin = pageEl.getBoundingClientRect()
  layerOf(pageEl, kind).append(...boxes.map((b) => bandEl(b, origin)))
}

function bandEl(b: Box, origin: { left: number; top: number }): HTMLElement {
  const band = document.createElement('div')
  band.className = 'os-band'
  band.style.left = `${round(b.left - origin.left)}px`
  band.style.top = `${round(b.top - origin.top)}px`
  band.style.width = `${round(b.right - b.left)}px`
  band.style.height = `${round(b.bottom - b.top)}px`
  return band
}

const round = (v: number): number => Math.round(v * 100) / 100

/** The page's `kind` layer, created on first use just below the text layer, in KINDS order. */
function layerOf(pageEl: HTMLElement, kind: BandKind): HTMLElement {
  const existing = pageEl.querySelector<HTMLElement>(`:scope > .os-bands--${kind}`)
  if (existing) return existing
  const layer = document.createElement('div')
  layer.className = `os-bands os-bands--${kind}`
  layer.setAttribute('aria-hidden', 'true')
  const above = KINDS.slice(KINDS.indexOf(kind) + 1)
    .map((k) => pageEl.querySelector<HTMLElement>(`:scope > .os-bands--${k}`))
    .find((el) => el !== null)
  const before = above ?? pageEl.querySelector<HTMLElement>(':scope > .textLayer')
  pageEl.insertBefore(layer, before ?? null)
  return layer
}

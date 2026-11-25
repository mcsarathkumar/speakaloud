// Sentence bands: the hover tint and the reading band drawn as ONE padded box per text line, in a layer per page
// between the canvas and the text layer (viewer.css blends it with the canvas, so the printed text stays crisp).
// A background on each text-layer span instead leaves gaps between runs and between lines. The text-layer spans keep
// their os-hover / os-reading classes (hit-testing and tests use them); only the drawing lives here.

export interface Box { left: number; top: number; right: number; bottom: number }
export type BandKind = 'hover' | 'reading'

/** Padding around a line's text, in CSS pixels. */
export const BAND_PAD_X = 4
export const BAND_PAD_Y = 3

const KINDS: BandKind[] = ['hover', 'reading'] // drawing order: the reading band is above the hover tint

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

/** What each pages container shows: the spans per kind. */
const state = new WeakMap<ParentNode, Record<BandKind, HTMLElement[]>>()

/**
 * Shows `spans` as the `kind` band in the pages container `root` (an empty list clears it). Spans being read get no
 * hover box, so the reading band always wins; both kinds are redrawn on every change (a sentence is a few spans).
 */
export function setBand(root: ParentNode, kind: BandKind, spans: HTMLElement[]): void {
  const s = state.get(root) ?? { hover: [], reading: [] }
  s[kind] = spans
  state.set(root, s)
  const reading = new Set(s.reading)
  draw(root, 'reading', s.reading)
  draw(root, 'hover', s.hover.filter((el) => !reading.has(el)))
}

function draw(root: ParentNode, kind: BandKind, spans: HTMLElement[]): void {
  for (const layer of root.querySelectorAll(`.os-bands--${kind}`)) layer.replaceChildren()
  const byPage = new Map<HTMLElement, Box[]>()
  for (const el of spans) {
    const pageEl = el.closest<HTMLElement>('.os-page')
    if (!pageEl) continue
    const r = el.getBoundingClientRect()
    const list = byPage.get(pageEl) ?? []
    list.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })
    byPage.set(pageEl, list)
  }
  for (const [pageEl, boxes] of byPage) {
    const origin = pageEl.getBoundingClientRect()
    const layer = layerOf(pageEl, kind)
    for (const b of lineBoxes(boxes)) {
      const band = document.createElement('div')
      band.className = 'os-band'
      band.style.left = `${round(b.left - origin.left)}px`
      band.style.top = `${round(b.top - origin.top)}px`
      band.style.width = `${round(b.right - b.left)}px`
      band.style.height = `${round(b.bottom - b.top)}px`
      layer.append(band)
    }
  }
}

const round = (v: number): number => Math.round(v * 100) / 100

/** The page's `kind` layer, created on first use just below the text layer (and the reading layer above the hover). */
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

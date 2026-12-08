// The hover tint, reading band and word box over the page: one padded box per text line (as in the PDF viewer), in viewport
// coordinates inside a fixed layer that never takes the pointer. The page's own elements are not touched.
import { lineBoxes, WORD_PAD_X, WORD_PAD_Y, type Box } from '../../highlight/sentence-bands'

export type PageBand = 'hover' | 'reading' | 'word'

/** The ranges still holding text in the page. */
export const liveRanges = (ranges: Range[]): Range[] =>
  ranges.filter((r) => !r.collapsed && r.startContainer.isConnected && r.endContainer.isConnected)

/** The client boxes of the live ranges (none without layout). */
export function rectsOf(ranges: Range[]): Box[] {
  return liveRanges(ranges)
    .flatMap((r) => (typeof r.getClientRects === 'function' ? [...r.getClientRects()] : []))
    .map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }))
    .filter((b) => b.right > b.left && b.bottom > b.top)
}

const round = (v: number): number => Math.round(v * 100) / 100

/** Draws into `container`: the word layer above the reading layer, that above the hover tint. */
export function createBands(container: HTMLElement) {
  const doc = container.ownerDocument
  const layer = (): HTMLElement => {
    const el = doc.createElement('div')
    el.className = 'os-bands'
    el.setAttribute('aria-hidden', 'true')
    container.append(el)
    return el
  }
  const layers: Record<PageBand, HTMLElement> = { hover: layer(), reading: layer(), word: layer() }
  return {
    /** Shows `ranges` as the `kind` band; an empty list clears it. */
    draw(kind: PageBand, ranges: Range[]): void {
      const rects = rectsOf(ranges)
      const boxes = kind === 'word' ? lineBoxes(rects, WORD_PAD_X, WORD_PAD_Y) : lineBoxes(rects)
      layers[kind].replaceChildren(...boxes.map((b) => {
        const band = doc.createElement('div')
        band.className = `os-band os-band--${kind}`
        band.setAttribute('data-os-band', kind)
        band.style.left = `${round(b.left)}px`
        band.style.top = `${round(b.top)}px`
        band.style.width = `${round(b.right - b.left)}px`
        band.style.height = `${round(b.bottom - b.top)}px`
        return band
      }))
    },
  }
}

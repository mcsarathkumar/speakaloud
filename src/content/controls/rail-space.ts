// Whether the control rail has room beside the page's text. In a narrow window (or with the side panel open) it has not,
// and would sit on the ends of the lines.
import type { ReaderDoc } from '../../text/extract'
import { rectsOf } from '../reading/bands'

/** From the right edge: the rail's 48px, its 12px margin and a little air. */
const RAIL_SPACE = 64

/** True when text of `doc` reaches into the rail's strip. Measured again when the document or the page's size changes. */
export function createRailSpace(win: Window) {
  let measured: { doc: ReaderDoc; width: number; height: number; crowded: boolean } | null = null
  return (doc: ReaderDoc | null): boolean => {
    if (!doc) return false
    const root = win.document.documentElement
    const width = root.clientWidth || win.innerWidth // without the scrollbar
    const height = root.scrollHeight
    if (measured?.doc !== doc || measured.width !== width || measured.height !== height) {
      // Lines starting beyond the window (a carousel, off-screen text) are not under the rail.
      const crowded = doc.ranges.some((ranges) => rectsOf(ranges).some((r) => r.left < width && r.right > width - RAIL_SPACE))
      measured = { doc, width, height, crowded }
    }
    return measured.crowded
  }
}

// How large the PDF viewer draws a page: "Fit" (the window's width, never above the reading size) or a percentage of
// the page's real size.

export type Zoom = 'fit' | number

export const ZOOM_MIN = 50
export const ZOOM_MAX = 300
/** CSS pixels per PDF point at 100%. */
export const CSS_PER_PT = 96 / 72
/** The largest scale "Fit" uses. */
export const FIT_MAX_SCALE = 1.5
const FIT_MIN_SCALE = 0.25

/** CSS pixels per point for a page `pageWidthPt` wide with `availablePx` of room. */
export function scaleFor(zoom: Zoom, pageWidthPt: number, availablePx: number): number {
  if (zoom !== 'fit') return (zoom / 100) * CSS_PER_PT
  return Math.max(FIT_MIN_SCALE, Math.min(FIT_MAX_SCALE, availablePx / pageWidthPt))
}

/** The next ten above (`dir` 1) or below (-1) `percent`, within the slider's range. */
export function stepZoom(percent: number, dir: 1 | -1): number {
  const next = dir > 0 ? Math.floor(percent / 10) * 10 + 10 : Math.ceil(percent / 10) * 10 - 10
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next))
}

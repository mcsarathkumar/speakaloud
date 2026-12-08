import { describe, expect, it } from 'vitest'
import { CSS_PER_PT, FIT_MAX_SCALE, scaleFor, stepZoom, ZOOM_MAX, ZOOM_MIN } from '../../../src/reader/zoom'

describe('scaleFor', () => {
  it('fits the page to the available width, between 0.25 and 1.5', () => {
    expect(scaleFor('fit', 612, 1200)).toBe(FIT_MAX_SCALE)
    expect(scaleFor('fit', 612, 306)).toBe(0.5)
    expect(scaleFor('fit', 612, 10)).toBe(0.25)
  })

  it('a percentage is of the real size (96 CSS pixels per 72 points), whatever the window', () => {
    expect(scaleFor(100, 612, 10)).toBeCloseTo(1.3333, 3)
    expect(scaleFor(200, 612, 10)).toBeCloseTo(2 * CSS_PER_PT, 6)
  })
})

describe('stepZoom', () => {
  it('goes to the next ten, within 50 and 300', () => {
    expect([stepZoom(113, 1), stepZoom(113, -1), stepZoom(110, 1), stepZoom(110, -1)]).toEqual([120, 110, 120, 100])
    expect([stepZoom(300, 1), stepZoom(50, -1)]).toEqual([ZOOM_MAX, ZOOM_MIN])
  })
})

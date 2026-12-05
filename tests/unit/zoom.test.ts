import { describe, expect, it } from 'vitest'
import { CSS_PER_PT, FIT_MAX_SCALE, scaleFor, ZOOM_STEPS } from '../../src/pdf/zoom'

describe('scaleFor', () => {
  it('fits the page to the available width, between 0.25 and 1.5', () => {
    expect(scaleFor('fit', 612, 1200)).toBe(FIT_MAX_SCALE)
    expect(scaleFor('fit', 612, 306)).toBe(0.5)
    expect(scaleFor('fit', 612, 10)).toBe(0.25)
  })

  it('a percentage is of the real size (96 CSS pixels per 72 points), whatever the window', () => {
    expect(scaleFor(100, 612, 10)).toBeCloseTo(1.3333, 3)
    expect(scaleFor(200, 612, 10)).toBeCloseTo(2 * CSS_PER_PT, 6)
    expect(ZOOM_STEPS).toEqual([50, 75, 90, 100, 125, 150, 200])
  })
})

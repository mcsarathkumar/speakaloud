import { describe, expect, it } from 'vitest'
import { LiveCanvases, MAX_LIVE_CANVASES, pagesToRelease } from '../../src/pdf/page-cache'

describe('pagesToRelease', () => {
  it('releases nothing while under the cap', () => {
    expect(pagesToRelease([1, 2, 3], new Set(), 8)).toEqual([])
    expect(pagesToRelease([1, 2, 3], new Set(), 3)).toEqual([])
  })
  it('releases the least recently needed pages first, down to the cap', () => {
    // Oldest first: 5 was needed longest ago.
    expect(pagesToRelease([5, 1, 9, 2, 7], new Set(), 3)).toEqual([5, 1])
  })
  it('keeps pages near the viewport and the page being read, even when they are old', () => {
    expect(pagesToRelease([5, 1, 9, 2, 7], new Set([5, 9]), 3)).toEqual([1, 2])
  })
  it('never releases a kept page, even if the kept pages alone exceed the cap', () => {
    expect(pagesToRelease([1, 2, 3, 4], new Set([1, 2, 3]), 2)).toEqual([4])
  })
  it('has a sane cap', () => {
    expect(MAX_LIVE_CANVASES).toBeGreaterThanOrEqual(4)
    expect(MAX_LIVE_CANVASES).toBeLessThanOrEqual(16)
  })
})

describe('LiveCanvases', () => {
  it('tracks use order and reports which pages to release after each use', () => {
    const live = new LiveCanvases(3)
    expect(live.use(1, new Set([1]))).toEqual([])
    expect(live.use(2, new Set([2]))).toEqual([])
    expect(live.use(3, new Set([3]))).toEqual([])
    expect(live.use(1, new Set([1]))).toEqual([]) // re-use moves 1 to the end
    expect(live.use(4, new Set([4]))).toEqual([2])
    expect(live.pages()).toEqual([3, 1, 4])
    live.drop(3)
    expect(live.pages()).toEqual([1, 4])
    // Scrolling through many pages one at a time never keeps more than the cap.
    for (let p = 5; p <= 40; p++) {
      live.use(p, new Set([p]))
      expect(live.pages().length).toBeLessThanOrEqual(3)
    }
  })
})

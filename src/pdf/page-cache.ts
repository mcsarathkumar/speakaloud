// Which rendered PDF pages keep their canvas. A US Letter page at 1.5x on a 2x display is ~17 MB of canvas backing
// store, so a long read would otherwise grow without bound. Pure: the viewer empties the canvases this names.

/** Canvases kept alive at once (pages near the viewport and the page being read are always kept). */
export const MAX_LIVE_CANVASES = 8

/**
 * `rendered`: pages that have a canvas, least recently needed first. Returns the pages whose canvas to release so
 * that at most `maxLive` remain, oldest first, never one in `keep`. If the kept pages alone exceed the cap, only the
 * others are released.
 */
export function pagesToRelease(rendered: number[], keep: Set<number>, maxLive: number): number[] {
  const excess = rendered.length - maxLive
  const out: number[] = []
  for (const p of rendered) {
    if (out.length >= excess) break
    if (!keep.has(p)) out.push(p)
  }
  return out
}

/** Use order of the pages that have a canvas. */
export class LiveCanvases {
  private order: number[] = []
  constructor(private maxLive = MAX_LIVE_CANVASES) {}

  /** `page` was needed (it has, or is getting, a canvas): returns the pages to release now (already forgotten). */
  use(page: number, keep: Set<number>): number[] {
    this.order = this.order.filter((p) => p !== page)
    this.order.push(page)
    const release = pagesToRelease(this.order, keep, this.maxLive)
    if (release.length) this.order = this.order.filter((p) => !release.includes(p))
    return release
  }

  drop(page: number): void {
    this.order = this.order.filter((p) => p !== page)
  }

  pages(): number[] {
    return [...this.order]
  }
}

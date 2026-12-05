// What a page read would read, extracted without starting one: for the listening bar and paragraph play while no read
// is loaded. Built when first needed and kept while its blocks stay in the page. An extraction can take long on a big
// page, so one that has gone stale (or found nothing) is repeated only every REBUILD_MS at most, however often it is
// asked for: a page that keeps replacing a block must not be extracted on every pointer move. A slow one waits longer
// still (COST_FACTOR times what it took), so that it never takes more than a small share of the page's time.
import type { ExtractOptions, ReaderDoc } from '../../text/extract'

/** A page extraction, or null when there is nothing to read. */
export type BuildPreview = (opts: ExtractOptions) => ReaderDoc | null

export const REBUILD_MS = 3000
const COST_FACTOR = 20

export function createPreview(now: () => number = () => Date.now()) {
  let build: BuildPreview | null = null
  let cached: ReaderDoc | null | undefined // undefined: not built yet
  let builtWith: boolean | undefined
  let builtAt = 0
  let gap = REBUILD_MS // from the end of the last build to the next automatic one

  /** Found nothing (content may still be loading), or blocks of it have left the page. */
  const stale = (): boolean => cached === null || !!cached?.blocks.some((b) => !b.isConnected)

  function get(skipClutter: boolean): ReaderDoc | null {
    if (!build) return null
    if (cached === undefined || builtWith !== skipClutter || (stale() && now() - builtAt >= gap)) {
      builtWith = skipClutter
      const started = now()
      try {
        cached = build({ skipClutter })
      } catch {
        cached = null
      }
      builtAt = now()
      gap = Math.max(REBUILD_MS, COST_FACTOR * (builtAt - started))
    }
    return cached ?? null
  }

  return {
    set(next: BuildPreview): void {
      build = next
      cached = undefined
    },
    get,
    /** How long after the last build a stale one is repeated. */
    gap: (): number => gap,
    /** Extracted now: for a start index, which must match what the worker is about to extract. */
    fresh(skipClutter: boolean): ReaderDoc | null {
      cached = undefined
      return get(skipClutter)
    },
  }
}

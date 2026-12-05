// What a page read would read, extracted without starting one: for the listening bar and paragraph play while no read
// is loaded. Built when first needed and kept while its blocks stay in the page.
import type { ExtractOptions, ReaderDoc } from '../../text/extract'

/** A page extraction, or null when there is nothing to read. */
export type BuildPreview = (opts: ExtractOptions) => ReaderDoc | null

export function createPreview() {
  let build: BuildPreview | null = null
  let cached: ReaderDoc | null | undefined // undefined: not built yet
  let builtWith: boolean | undefined

  function get(skipClutter: boolean): ReaderDoc | null {
    if (!build) return null
    if (cached === undefined || builtWith !== skipClutter || cached?.blocks.some((b) => !b.isConnected)) {
      builtWith = skipClutter
      try {
        cached = build({ skipClutter })
      } catch {
        cached = null
      }
    }
    return cached
  }

  return {
    set(next: BuildPreview): void {
      build = next
      cached = undefined
    },
    get,
    /** Extracted now: for a start index, which must match what the worker is about to extract. */
    fresh(skipClutter: boolean): ReaderDoc | null {
      cached = undefined
      return get(skipClutter)
    },
  }
}

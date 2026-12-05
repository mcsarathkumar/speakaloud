// Content-script message handling, free of chrome.* so it can be unit tested with jsdom.
// Page text leaves the page only as the reply to 'content/extract' (to the extension's own worker).
import { wordsRemaining } from '../reader/math'
import type { ContentResult, ExtractMode, PlaybackEvent } from '../shared/messages'
import { extractPage, extractSelection, type ExtractOptions } from '../text/extract'
import type { Overlay } from './overlay/host'

export interface ContentDeps {
  doc: Document
  /** Called before each extraction; the defaults apply when it fails. */
  loadOptions(): Promise<ExtractOptions>
  /** The on-page layer, created on the first 'content/show' or 'content/extract'. */
  createOverlay(): Overlay
  /** All-sites mode: true in a top frame while the flag is on. Absent or failing: the layer never shows by itself. */
  mayAutoShow?(): Promise<boolean>
}

/** A page must have this many words for the layer to show by itself. */
const AUTO_SHOW_WORDS = 150

type Reply = (r: ContentResult) => void

export function createContentHandler(deps: ContentDeps) {
  let overlay: Overlay | null = null
  let previewing = false // the layer has been given a way to preview the page
  let asked = 0 // the worker's show, hide and read requests so far

  const safely = (fn: () => void) => {
    try { fn() } catch { /* the on-page layer must never break the page or playback */ }
  }
  const layer = (): Overlay => (overlay ??= deps.createOverlay())

  /** The layer extracts the page when it needs to know it without a read (listening bar, paragraph play). */
  function preview(): void {
    safely(() => {
      layer().setPreview((options) => {
        const doc = extractPage(deps.doc, options)
        return 'error' in doc ? null : doc
      })
      previewing = true
    })
  }

  function show(): void {
    safely(() => layer().show())
    preview() // shows only: nothing is read
  }

  async function options(): Promise<ExtractOptions> {
    try {
      return await deps.loadOptions()
    } catch {
      return {} // the defaults
    }
  }

  /** The registered (all-sites) injection: shows the layer on a page with enough to read, unless asked otherwise. */
  async function autoShow(): Promise<void> {
    const before = asked
    try {
      if (!(await deps.mayAutoShow?.())) return
      const doc = extractPage(deps.doc, await options())
      if ('error' in doc || wordsRemaining(doc.items, 0) < AUTO_SHOW_WORDS) return
      if (asked === before) show()
    } catch { /* the reloaded extension's dead script, or a page that cannot be extracted */ }
  }

  async function extract(mode: ExtractMode, reply: Reply): Promise<void> {
    safely(() => layer().show())
    if (!previewing) preview()
    const doc = (mode === 'selection' ? extractSelection : extractPage)(deps.doc, await options())
    if ('error' in doc) {
      // Nothing new to read (e.g. "Read selection" with nothing selected): a read of this page that is playing
      // keeps its items, ranges and highlight.
      reply({ items: [], error: doc.error })
      return
    }
    safely(() => layer().setRead(doc))
    // Items only: ranges stay in the page.
    reply({ items: doc.items.map(({ id, text, paragraph }) => ({ id, text, paragraph })) })
  }

  return {
    autoShow,
    /** chrome.runtime.onMessage-shaped: returns true only when it will reply asynchronously. */
    handle(msg: unknown, reply: Reply): true | undefined {
      const type = (msg as { type?: unknown } | null)?.type
      if (type === 'content/extract' || type === 'content/show' || type === 'content/hide') asked++
      if (type === 'content/extract') {
        const mode = (msg as { mode?: unknown }).mode === 'selection' ? 'selection' : 'page'
        void extract(mode, reply).catch(() => reply({ items: [], error: { kind: 'no-text', message: 'This page cannot be read.' } }))
        return true
      }
      if (type === 'content/show') show()
      else if (type === 'content/hide') safely(() => overlay?.hide())
      else if (typeof type === 'string' && type.startsWith('evt/')) safely(() => overlay?.onEvent(msg as PlaybackEvent))
      return undefined
    },
  }
}

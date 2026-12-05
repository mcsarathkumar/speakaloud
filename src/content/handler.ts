// Content-script message handling, free of chrome.* so it can be unit tested with jsdom.
// Page text leaves the page only as the reply to 'content/extract' (to the extension's own worker).
import type { ContentResult, ExtractMode, PlaybackEvent } from '../shared/messages'
import { extractPage, extractSelection, type ExtractOptions } from '../text/extract'
import type { Overlay } from './overlay/host'

export interface ContentDeps {
  doc: Document
  /** Called before each extraction; the defaults apply when it fails. */
  loadOptions(): Promise<ExtractOptions>
  /** The on-page layer, created on the first 'content/show' or 'content/extract'. */
  createOverlay(): Overlay
}

type Reply = (r: ContentResult) => void

export function createContentHandler(deps: ContentDeps) {
  let overlay: Overlay | null = null
  let previewing = false // the layer has been given a way to preview the page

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

  async function extract(mode: ExtractMode, reply: Reply): Promise<void> {
    safely(() => layer().show())
    if (!previewing) preview()
    let options: ExtractOptions = {}
    try {
      options = await deps.loadOptions()
    } catch { /* the defaults */ }
    const doc = (mode === 'selection' ? extractSelection : extractPage)(deps.doc, options)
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
    /** chrome.runtime.onMessage-shaped: returns true only when it will reply asynchronously. */
    handle(msg: unknown, reply: Reply): true | undefined {
      const type = (msg as { type?: unknown } | null)?.type
      if (type === 'content/extract') {
        const mode = (msg as { mode?: unknown }).mode === 'selection' ? 'selection' : 'page'
        void extract(mode, reply).catch(() => reply({ items: [], error: { kind: 'no-text', message: 'This page cannot be read.' } }))
        return true
      }
      if (type === 'content/show') {
        safely(() => layer().show())
        preview() // shows only: nothing is read
      } else if (type === 'content/hide') safely(() => overlay?.hide())
      else if (typeof type === 'string' && type.startsWith('evt/')) safely(() => overlay?.onEvent(msg as PlaybackEvent))
      return undefined
    },
  }
}

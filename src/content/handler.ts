// Content-script message handling, free of chrome.* so it can be unit tested with jsdom.
// Page text leaves the page only as the reply to 'content/extract' (to the extension's own worker).
import { isProbablyReaderable } from '@mozilla/readability'
import { wordsRemaining } from '../shared/reading-math'
import type { ContentResult, ExtractMode, PlaybackEvent } from '../shared/messages'
import { extractPage, extractSelection, type ExtractOptions, type ReaderDoc } from '../text/extract'
import type { Overlay } from './overlay/host'

export interface ContentDeps {
  doc: Document
  /** Called before each extraction; the defaults apply when it fails. */
  loadOptions(): Promise<ExtractOptions>
  /** The on-page layer, created on the first 'content/show' or 'content/extract'. */
  createOverlay(onClose: () => void): Overlay
  /** All-sites mode: see mayShowByItself. Absent or failing: the layer never shows by itself. */
  mayAutoShow?(): Promise<boolean>
}

/** A page must have this many words for the layer to show by itself. */
const AUTO_SHOW_WORDS = 150
/** A page with fewer characters than this cannot have them (with or without spaces): it is not even extracted. */
const AUTO_SHOW_CHARS = 300

/** All-sites mode shows the layer by itself in a top frame only, while the user's flag is on. */
export async function mayShowByItself(win: { top: unknown }, allSites: () => Promise<boolean>): Promise<boolean> {
  return win.top === win && (await allSites())
}

type Reply = (r: ContentResult) => void

export function createContentHandler(deps: ContentDeps) {
  let overlay: Overlay | null = null
  let previewing = false // the layer has been given a way to preview the page
  let asked = 0 // the worker's show, hide and read requests so far
  let closed = false // by the user: this document never shows the layer by itself again

  const safely = (fn: () => void) => {
    try { fn() } catch { /* the on-page layer must never break the page or playback */ }
  }
  const layer = (): Overlay => (overlay ??= deps.createOverlay(() => { closed = true }))
  /** Chrome's built-in PDF viewer: the layer would lie over it and can do nothing there. */
  const isPdf = (): boolean => deps.doc.contentType === 'application/pdf'

  /**
   * The layer extracts the page when it needs to know it without a read (listening bar, paragraph play). `ready` is an
   * extraction just made: its first request, with the same options, gets it instead of a second one.
   */
  function preview(ready?: { skipClutter: boolean; doc: ReaderDoc }): void {
    safely(() => {
      layer().setPreview((options) => {
        const made = ready
        ready = undefined
        if (made && made.skipClutter === (options.skipClutter !== false)) return made.doc
        const doc = extractPage(deps.doc, options)
        return 'error' in doc ? null : doc
      })
      previewing = true
    })
  }

  function show(ready?: Parameters<typeof preview>[0]): void {
    if (isPdf()) return
    safely(() => layer().show())
    preview(ready) // shows only: nothing is read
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
      if (closed || !(await deps.mayAutoShow?.())) return
      if ((deps.doc.body?.textContent?.length ?? 0) < AUTO_SHOW_CHARS) return
      // A cheap look first: extraction copies the whole page, which is too much to do on every web app.
      if (!isProbablyReaderable(deps.doc)) return
      const used = await options()
      if (asked !== before || closed) return
      const doc = extractPage(deps.doc, used)
      if ('error' in doc || wordsRemaining(doc.items, 0) < AUTO_SHOW_WORDS) return
      show({ skipClutter: used.skipClutter !== false, doc })
    } catch { /* the reloaded extension's dead script, or a page that cannot be extracted */ }
  }

  async function extract(mode: ExtractMode, reply: Reply): Promise<void> {
    const ui = !isPdf()
    if (ui) safely(() => layer().show())
    if (ui && !previewing) preview()
    const doc = (mode === 'selection' ? extractSelection : extractPage)(deps.doc, await options())
    if ('error' in doc) {
      // Nothing new to read (e.g. "Read selection" with nothing selected): a read of this page that is playing
      // keeps its items, ranges and highlight.
      reply({ items: [], error: doc.error })
      return
    }
    if (ui) safely(() => layer().setRead(doc))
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

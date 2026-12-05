// Content-script message handling, free of chrome.* so it can be unit tested with jsdom.
// Page text leaves the page only as the reply to 'content/extract' (to the extension's own worker).
import type { ContentResult, ExtractMode, PlaybackEvent } from '../shared/messages'
import type { SentenceItem } from '../shared/types'
import { extractPage, extractSelection, type ExtractOptions } from '../text/extract'

export interface HighlightLike { show(ranges: Range[] | undefined): void; clear(): void }

export interface ContentDeps {
  doc: Document
  /** Called before each extraction; the defaults apply when it fails. */
  loadOptions(): Promise<ExtractOptions>
  /** Called once per extraction; null when highlighting is turned off in the settings. */
  makeHighlighter(): Promise<HighlightLike | null>
}

type Reply = (r: ContentResult) => void

export function createContentHandler(deps: ContentDeps) {
  let items: SentenceItem[] = []
  let ranges = new Map<number, Range[]>() // by item id, from the last extraction
  let highlighter: HighlightLike | null = null

  const safely = (fn: () => void) => {
    try { fn() } catch { /* highlighting must never break the page or playback */ }
  }

  async function extract(mode: ExtractMode, reply: Reply): Promise<void> {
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
    const prev = highlighter
    safely(() => prev?.clear())
    items = doc.items
    ranges = new Map(doc.items.map((it, i) => [it.id, doc.ranges[i]!]))
    try {
      highlighter = await deps.makeHighlighter()
    } catch {
      highlighter = null
    }
    // Items only: ranges stay in the page.
    reply({ items: items.map(({ id, text, paragraph }) => ({ id, text, paragraph })) })
  }

  function onEvent(evt: PlaybackEvent): void {
    if (evt.type === 'evt/sentence') {
      const item = Number.isInteger(evt.index) ? items[evt.index] : undefined
      safely(() => highlighter?.show(item ? ranges.get(item.id) : undefined))
    } else if (evt.type === 'evt/state' && (evt.state?.status === 'idle' || evt.state?.status === 'error')) {
      safely(() => highlighter?.clear())
    }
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
      // 'content/show' and 'content/hide' (the on-page layer) are accepted without a reply.
      if (type === 'evt/sentence' || type === 'evt/state') onEvent(msg as PlaybackEvent)
      return undefined
    },
  }
}

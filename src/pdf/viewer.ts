// PDF viewer page (chrome-extension://<id>/src/pdf/viewer.html?src=<encoded URL>): downloads the PDF, extracts its
// text with PDF.js into sentences (pdf-text.ts), renders pages with canvas + text layer lazily (pages near the
// viewport, or on demand when a sentence on an unrendered page is reached), and highlights the text-layer spans of
// the sentence being read. The reader shell (reader-shell.tsx) hosts the header, cards and the player pill; hovering
// a sentence tints it and clicking it jumps there (sentence-pointer.ts). Auto-Skip (build-reading.ts) leaves the
// skipped block kinds and text cuts out of what is read; switching a category rebuilds the items mid-read. Limit: when
// the skip settings leave nothing to read at load time, the no-text notice shows and a later switch does not rebuild.
// PDF.js and its worker are bundled with the extension: no remote code.
import '../ui-kit/tokens.css'
import '../ui-kit/components.css'
import '../reader/reader.css'
import './viewer.css'
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist'
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { DEFAULT_SETTINGS, loadSettings, onSettingsChanged, type Settings, type SkipSettings } from '../shared/settings'
import type { PlaybackState } from '../shared/types'
import { describeLoadError, NO_TEXT_MESSAGE, parseSrc, pdfTitleFrom, settle } from './pdf-errors'
import { chromeNoticeDeps, loadError, loadErrorNoticeOrFallback, readFileUrl } from './file-access'
import { groupIntoParagraphs, type PdfTextItem } from './pdf-text'
import { buildReading, mapSentenceIndex, pageText, paragraphOrder } from './build-reading'
import type { PdfSentenceSpan } from './pdf-items'
import { classifyBlocks, type PdfPageText } from './skip-blocks'
import { renderShell, type ReaderShellProps } from './reader-shell'
import { FollowScroll } from './follow-scroll'
import { PdfPages } from './pdf-pages'
import { firstSentenceOnPage } from './sentence-map'
import { SentenceTargets } from './sentence-pointer'

GlobalWorkerOptions.workerSrc = workerSrc

/** v1: text is extracted from at most this many pages (all of them are rendered lazily). */
const MAX_PAGES = 2000

async function loadBytes(src: URL): Promise<Uint8Array> {
  if (src.protocol === 'file:') return readFileUrl(src.href)
  let res: Response
  try {
    res = await fetch(src.href, { credentials: 'include' })
  } catch {
    throw loadError(`Could not download ${src.href}`)
  }
  if (!res.ok) throw loadError(`HTTP ${res.status}`)
  return new Uint8Array(await res.arrayBuffer())
}

function errorState(s: Pick<Settings, 'voice' | 'speed'>, message: string): PlaybackState {
  return { status: 'error', index: 0, total: 0, voice: s.voice, speed: s.speed, error: { kind: 'no-text', message } }
}

const shellEl = document.getElementById('shell')!
const pagesEl = document.getElementById('pages')!

async function main(): Promise<void> {
  let pages: PdfPages | null = null
  let spans: PdfSentenceSpan[] = []
  const targets = new SentenceTargets()
  const follow = new FollowScroll()
  const props: ReaderShellProps = {
    title: 'PDF',
    tabId: null,
    items: null,
    notice: { kind: 'loading', message: 'Opening the PDF…' },
    localState: null,
    // Play (and Alt+A) starts at the first sentence of the first page in view, under the sticky header.
    startIndexForPlay: () => {
      if (!pages) return 0
      const top = document.querySelector('.rd-header')?.getBoundingClientRect().bottom ?? 0
      return firstSentenceOnPage(spans, pages.firstVisiblePage(top))
    },
    onSentence: (index, s, follows) => void pages?.highlight(index, spans[index], s, follows),
    onIdle: () => pages?.clear(),
    pages: pagesEl,
    targets,
    follow,
  }
  const show = (patch: Partial<ReaderShellProps>) => {
    Object.assign(props, patch)
    renderShell(shellEl, { ...props })
  }
  shown = show
  show({})

  const tabId = (await chrome.tabs.getCurrent().catch(() => undefined))?.id ?? null
  show({ tabId })
  const src = parseSrc(new URLSearchParams(location.search).get('src'))
  if (!src) {
    show({ notice: { kind: 'invalid', message: 'No PDF to open: the address is missing or not an http, https or file URL.' } })
    return
  }
  document.title = `${pdfTitleFrom(src)} – openspeech_phonon`
  show({ title: pdfTitleFrom(src) })

  let doc: PDFDocumentProxy
  try {
    const data = await loadBytes(src)
    doc = await getDocument({ data, useWasm: false }).promise
  } catch (err) {
    const notice = await loadErrorNoticeOrFallback(err, src, chromeNoticeDeps(chrome, () => location.reload()))
    show({ notice })
    return
  }

  pages = new PdfPages(pagesEl, doc, targets, follow)
  const pageTexts: PdfPageText[] = []
  const count = Math.min(doc.numPages, MAX_PAGES)
  try {
    for (let n = 1; n <= count; n++) {
      const page = await doc.getPage(n)
      const text = await page.getTextContent()
      pages.add(page, text)
      // Marked content is excluded (the default), so item i is text-layer span i. Boxes are in user space: the
      // classification measures its bands from the page box's bottom edge, view[1].
      pageTexts.push(pageText(n, page.view, groupIntoParagraphs(n, text.items as PdfTextItem[])))
    }
  } catch (err) {
    show({ notice: { kind: 'other', message: describeLoadError(err, src, chrome.runtime.id).message } })
    return
  }
  // Auto-Skip: the classification does not depend on the settings, so it is worked out once per document; a switched
  // category only rebuilds the items from it.
  const blocks = classifyBlocks(pageTexts)
  const order = paragraphOrder(pageTexts)
  let skip: SkipSettings = (await loadSettings()).skip
  const built = buildReading(pageTexts, blocks, skip)
  spans = built.spans
  targets.setSpans(spans)

  if (built.items.length === 0) {
    // Nothing to read: say so in this tab's own shell, without starting the reader (Review Focus 2). Nothing is
    // broadcast: playback events belong to the offscreen controller (the worker ignores any other sender), and a popup
    // on this tab points to these controls.
    const state = errorState(await loadSettings(), NO_TEXT_MESSAGE)
    show({ notice: { kind: 'no-text', message: NO_TEXT_MESSAGE }, localState: state })
    return
  }
  const more = doc.numPages > MAX_PAGES ? ` Only the first ${MAX_PAGES} of ${doc.numPages} pages are read.` : ''
  show({ items: built.items, notice: more ? { kind: 'partial', message: more.trim() } : null })

  // A skip category switched (here or in another tab): rebuild, and let the shell continue a read in progress at the
  // same sentence (use-read-rebuild.ts). The band is cleared; the restarted read draws it again.
  onSettingsChanged((s) => {
    if (JSON.stringify(s.skip) === JSON.stringify(skip)) return
    skip = s.skip
    const old = spans
    const next = buildReading(pageTexts, blocks, skip)
    spans = next.spans
    targets.setSpans(spans)
    pages?.clear()
    show({ items: next.items, mapIndex: (i) => mapSentenceIndex(old, next.spans, i, order) })
  })
}

/** Set once main() can render the shell; a start-up failure before that renders it directly. */
let shown: ((patch: Partial<ReaderShellProps>) => void) | null = null

// Whatever goes wrong, the tab shows it rather than hanging on "Opening the PDF…".
void settle(main, (message) => {
  const patch: Partial<ReaderShellProps> = { notice: null, localState: errorState(DEFAULT_SETTINGS, message) }
  if (shown) shown(patch)
  else
    renderShell(shellEl, {
      title: 'PDF',
      tabId: null,
      items: null,
      notice: null,
      localState: null,
      startIndexForPlay: () => 0,
      onSentence: () => {},
      onIdle: () => {},
      ...patch,
    })
})

// PDF viewer page (chrome-extension://<id>/src/pdf/viewer.html?src=<encoded URL>): downloads the PDF, extracts its
// text with PDF.js into sentences (pdf-text.ts), renders pages with canvas + text layer lazily (pages near the
// viewport, or on demand when a sentence on an unrendered page is reached), and highlights the text-layer spans of
// the sentence being read. The reader shell (reader-shell.tsx) hosts the header, cards and the player pill; hovering
// a sentence tints it and clicking it jumps there (sentence-pointer.ts).
// PDF.js and its worker are bundled with the extension: no remote code.
import '../ui-kit/tokens.css'
import '../ui-kit/components.css'
import '../reader/reader.css'
import './viewer.css'
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist'
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { DEFAULT_SETTINGS, loadSettings, type Settings } from '../shared/settings'
import type { PlaybackState } from '../shared/types'
import { describeLoadError, NO_TEXT_MESSAGE, parseSrc, pdfTitleFrom, settle } from './pdf-errors'
import { chromeNoticeDeps, loadError, loadErrorNoticeOrFallback, readFileUrl } from './file-access'
import { groupIntoParagraphs, type PdfParagraph, type PdfTextItem } from './pdf-text'
import { buildPdfItems, type PdfSentenceSpan } from './pdf-items'
import { renderShell, type ReaderShellProps } from './reader-shell'
import { FollowScroll } from './follow-scroll'
import { PdfPages } from './pdf-pages'
import type { Notice } from './notice'
import { openBook } from '../library/book-store'
import { loadPosition, positionOf, savePosition, sentenceFor } from './last-position'
import { headerBottom } from './page-scroll'
import { PdfSearch } from './search-bands'
import { firstSentenceOnPage } from './sentence-map'
import { SentenceTargets } from './sentence-pointer'
import { ThumbnailRenderer } from './thumbnail-renderer'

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

/** Tells the pages the tab's zoom, now and when it changes (no permission needed). */
async function followBrowserZoom(tabId: number, pages: PdfPages): Promise<void> {
  chrome.tabs.onZoomChange.addListener((e) => {
    if (e.tabId === tabId) pages.setBrowserZoom(e.newZoomFactor)
  })
  pages.setBrowserZoom(await chrome.tabs.getZoom(tabId).catch(() => 1))
}

const shellEl = document.getElementById('shell')!
const pagesEl = document.getElementById('pages')!

async function main(): Promise<void> {
  let pages: PdfPages | null = null
  let spans: PdfSentenceSpan[] = []
  /** The page of the sentence being read (search starts from it); null when nothing is. */
  let readingPage: number | null = null
  let sentences = 0
  /** Names this document in storage (last-position.ts); null until it is open. */
  let docId: string | null = null
  /** The sentence listening is at, or was when the file was last open. */
  let last: number | null = null
  /** Keeps the place for next time: only listening moves it, never scrolling. */
  const remember = (index: number): void => {
    last = index
    const pos = positionOf(spans, index)
    if (docId && pos) void savePosition(docId, pos)
  }
  /** Where sentence `index` begins on its page; undefined until that page's text is rendered. */
  const startOf = (index: number): HTMLElement | undefined => {
    const span = spans[index]
    return span && pages?.textDivsOf(span.page)?.[span.itemIndexes[0]!]
  }
  const onScreen = (index: number): boolean => {
    const r = startOf(index)?.getBoundingClientRect()
    return !!r && r.bottom > headerBottom() && r.top < window.innerHeight
  }
  const targets = new SentenceTargets()
  const follow = new FollowScroll()
  const props: ReaderShellProps = {
    title: 'PDF',
    tabId: null,
    items: null,
    notice: { kind: 'loading', message: 'Opening the PDF…' },
    localState: null,
    // Play (and Alt+A) goes back to where listening was while that is on screen (but not to the document's very last
    // sentence, where a finished read stops); else it starts at the first sentence of the first page in view.
    startIndexForPlay: () => {
      if (!pages) return 0
      if (last !== null && last < sentences - 1 && onScreen(last)) return last
      return firstSentenceOnPage(spans, pages.firstVisiblePage(headerBottom()))
    },
    onSentence: (index, s, follows) => {
      readingPage = spans[index]?.page ?? null
      remember(index)
      void pages?.highlight(index, spans[index], s, follows)
    },
    onIdle: () => {
      readingPage = null
      pages?.clear()
    },
    spanAt: (index) => spans[index],
    drawWord: (index, span, from, to) => void pages?.highlightWord(index, span, from, to),
    clearWord: () => pages?.clearWord(),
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
  // Either a file opened from the reader's home page (?book=) or an address (?src=).
  const params = new URLSearchParams(location.search)
  const bookId = params.get('book')
  const book = bookId ? await openBook(bookId) : null
  const src = bookId ? null : parseSrc(params.get('src'))
  if (!book && !src) {
    const message = bookId
      ? 'This file is no longer in the recent books. Open it again from the reader.'
      : 'No PDF to open: the address is missing or not an http, https or file URL.'
    show({ notice: { kind: 'invalid', message } })
    return
  }
  const title = book ? book.name : pdfTitleFrom(src!)
  document.title = `${title} – openspeech_phonon`
  show({ title })

  let doc: PDFDocumentProxy
  try {
    const data = book ? new Uint8Array(await book.data.arrayBuffer()) : await loadBytes(src!)
    doc = await getDocument({ data, useWasm: false, wasmUrl: chrome.runtime.getURL('pdfjs-wasm/') }).promise
  } catch (err) {
    const notice: Notice = src
      ? await loadErrorNoticeOrFallback(err, src, chromeNoticeDeps(chrome, () => location.reload()))
      : { kind: 'other', message: 'This file could not be read as a PDF.' }
    show({ notice })
    return
  }

  pages = new PdfPages(pagesEl, doc, targets, follow)
  if (tabId !== null) await followBrowserZoom(tabId, pages)
  const paragraphs: PdfParagraph[] = []
  /** Each page's height over its width, for the thumbnails' room before they are drawn. */
  const ratios: number[] = []
  const count = Math.min(doc.numPages, MAX_PAGES)
  try {
    for (let n = 1; n <= count; n++) {
      const page = await doc.getPage(n)
      const text = await page.getTextContent()
      pages.add(page, text)
      const box = page.getViewport({ scale: 1 })
      ratios[n] = box.height / box.width
      // Marked content is excluded (the default), so item i is text-layer span i.
      paragraphs.push(...groupIntoParagraphs(n, text.items as PdfTextItem[]))
    }
  } catch (err) {
    show({ notice: { kind: 'other', message: src ? describeLoadError(err, src, chrome.runtime.id).message : 'This PDF could not be read.' } })
    return
  }
  const search = new PdfSearch(pagesEl, pages, paragraphs, follow, () => readingPage)
  const view = pages
  const renderer = new ThumbnailRenderer(doc)
  show({
    view: {
      pageCount: view.pageCount,
      goToPage: (n) => view.goToPage(n),
      setZoom: (z) => view.setZoom(z),
      percentOf: (n) => view.percentOf(n),
      onResize: (cb) => view.onResize(cb),
      onPageInView: (cb) => view.onPageInView(cb),
      thumbs: { draw: (n, canvas) => renderer.draw(n, canvas), ratio: (n) => ratios[n] ?? 1.3 },
      search: { search: (q) => search.search(q), step: (d) => search.step(d), close: () => search.close() },
    },
  })
  const built = buildPdfItems(paragraphs)
  spans = built.spans
  sentences = built.items.length
  targets.setSpans(spans)
  if (built.items.length === 0) {
    // No text at all: say so in this tab's own shell, without starting the reader (Review Focus 2). Nothing is
    // broadcast: playback events belong to the offscreen controller (the worker ignores any other sender), and a popup
    // on this tab points to these controls.
    const state = errorState(await loadSettings(), NO_TEXT_MESSAGE)
    show({ notice: { kind: 'no-text', message: NO_TEXT_MESSAGE }, localState: state })
    return
  }
  // Before the items are shown, so that Auto-Play starts from the restored place too. The page count is part of the
  // name because PDFs without their own ID can share a fingerprint.
  docId = `${doc.fingerprints[0]}:${doc.numPages}`
  const stored = await loadPosition(docId)
  // A sentence of a read this tab already has (reported while the file was loading) comes before the stored place.
  const at = last ?? (stored && sentenceFor(spans, stored))
  if (at !== null) {
    last = at
    await view.highlight(at, spans[at], { ...(await loadSettings()), highlight: true }, false)
    // At once, not smoothly: Auto-Play looks at what is on screen as soon as the items are shown.
    follow.expectOwnScroll()
    startOf(at)?.scrollIntoView({ block: 'center', behavior: 'instant' })
  }
  const more = doc.numPages > MAX_PAGES ? ` Only the first ${MAX_PAGES} of ${doc.numPages} pages are read.` : ''
  show({ items: built.items, notice: more ? { kind: 'partial', message: more.trim() } : null })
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

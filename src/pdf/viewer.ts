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
  const targets = new SentenceTargets()
  const follow = new FollowScroll()
  const props: ReaderShellProps = {
    title: 'PDF',
    tabId: null,
    items: null,
    notice: { kind: 'loading', message: 'Opening the PDF…' },
    localState: null,
    // Play (and Alt+A) starts at the first sentence of the first page in view, under the fixed header.
    startIndexForPlay: () => {
      if (!pages) return 0
      const top = document.querySelector('.rd-header')?.getBoundingClientRect().bottom ?? 0
      return firstSentenceOnPage(spans, pages.firstVisiblePage(top))
    },
    onSentence: (index, s, follows) => {
      readingPage = spans[index]?.page ?? null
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
    doc = await getDocument({ data, useWasm: false, wasmUrl: chrome.runtime.getURL('pdfjs-wasm/') }).promise
  } catch (err) {
    const notice = await loadErrorNoticeOrFallback(err, src, chromeNoticeDeps(chrome, () => location.reload()))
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
    show({ notice: { kind: 'other', message: describeLoadError(err, src, chrome.runtime.id).message } })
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
  targets.setSpans(spans)
  if (built.items.length === 0) {
    // No text at all: say so in this tab's own shell, without starting the reader (Review Focus 2). Nothing is
    // broadcast: playback events belong to the offscreen controller (the worker ignores any other sender), and a popup
    // on this tab points to these controls.
    const state = errorState(await loadSettings(), NO_TEXT_MESSAGE)
    show({ notice: { kind: 'no-text', message: NO_TEXT_MESSAGE }, localState: state })
    return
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

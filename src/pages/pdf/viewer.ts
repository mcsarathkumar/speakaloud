// PDF viewer page (chrome-extension://<id>/src/pages/pdf/viewer.html?src=<encoded URL>): downloads the PDF, extracts its
// text with PDF.js into sentences (pdf-text.ts), renders pages with canvas + text layer lazily (pages near the
// viewport, or on demand when a sentence on an unrendered page is reached), and highlights the text-layer spans of
// the sentence being read. Everything around the pages (header, player, resume, errors) is the shared reader (Reader.tsx).
// PDF.js and its worker are bundled with the extension: no remote code.
import '../../ui/kit/tokens.css'
import '../../ui/kit/components.css'
import '../../reader/player/player.css'
import '../../reader/screen.css'
import './text-layer.css'
import { getDocument, GlobalWorkerOptions, PasswordResponses, type PDFDocumentProxy } from 'pdfjs-dist'
// oxlint-disable-next-line import/default -- Vite's ?url import is the file's address
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { describeLoadError, NO_TEXT_MESSAGE, parseSrc, pdfTitleFrom } from './errors'
import { chromeNoticeDeps, loadError, loadErrorNoticeOrFallback, readFileUrl } from './file-access'
import { groupIntoParagraphs, type PdfParagraph, type PdfTextItem } from '../../formats/pdf/pdf-text'
import { buildPdfItems, paragraphRange } from '../../formats/pdf/pdf-items'
import { withoutPageFurniture } from '../../formats/pdf/page-furniture'
import { loadSettings, onSettingsChanged } from '../../shared/settings'
import { PdfPages } from './pages'
import type { Notice } from '../../reader/notice'
import { openBook } from '../../library/book-store'
import { PdfSearch } from './search'
import { SentenceTargets } from './sentences'
import { ThumbnailRenderer } from './thumbnails'
import { renderReader } from '../../reader/Reader'
import type { OpenContext, ReaderView } from '../../reader/source'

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

/** Tells the pages the tab's zoom, now and when it changes (no permission needed). */
async function followBrowserZoom(tabId: number, pages: PdfPages): Promise<void> {
  chrome.tabs.onZoomChange.addListener((e) => {
    if (e.tabId === tabId) pages.setBrowserZoom(e.newZoomFactor)
  })
  pages.setBrowserZoom(await chrome.tabs.getZoom(tabId).catch(() => 1))
}

/** What is read is worked out once, on opening: a changed choice opens the file again, in the tab being looked at. */
function reopenOnChange(skipPageNumbers: boolean): void {
  onSettingsChanged((s) => {
    if (s.skipPageNumbers !== skipPageNumbers && document.visibilityState === 'visible') location.reload()
  })
}

const pagesEl = document.getElementById('pages')!

/** Opens the file of ?book= (from the reader's home page) or the address of ?src=. */
async function open({ tabId, follow, setTitle, askPassword }: OpenContext): Promise<{ view: ReaderView } | { problem: Notice }> {
  const params = new URLSearchParams(location.search)
  const bookId = params.get('book')
  const book = bookId ? await openBook(bookId) : null
  const src = bookId ? null : parseSrc(params.get('src'))
  if (!book && !src) {
    const message = bookId
      ? 'This file is no longer in the recent books. Open it again from the reader.'
      : 'No PDF to open: the address is missing or not an http, https or file URL.'
    return { problem: { kind: 'invalid', message } }
  }
  setTitle(book ? book.name : pdfTitleFrom(src!))

  let doc: PDFDocumentProxy
  try {
    const data = book ? new Uint8Array(await book.data.arrayBuffer()) : await loadBytes(src!)
    const task = getDocument({ data, useWasm: false, wasmUrl: chrome.runtime.getURL('pdfjs-wasm/') })
    // PDF.js decrypts the file itself and asks until the password opens it.
    task.onPassword = (use: (password: string) => void, reason: number) => {
      void askPassword(reason === PasswordResponses.INCORRECT_PASSWORD).then(use)
    }
    doc = await task.promise
  } catch (err) {
    const problem: Notice = src
      ? await loadErrorNoticeOrFallback(err, src, chromeNoticeDeps(chrome, () => location.reload()))
      : { kind: 'other', message: 'This file could not be read as a PDF.' }
    return { problem }
  }

  const targets = new SentenceTargets()
  const pages = new PdfPages(pagesEl, doc, targets, follow)
  if (tabId !== null) await followBrowserZoom(tabId, pages)
  const paragraphs: PdfParagraph[] = []
  /** Each page's height over its width, for the thumbnails' room before they are drawn. */
  const ratios: number[] = []
  /** Each page's box in its own units, [left, bottom, right, top]: where its margins are. */
  const boxes: number[][] = []
  const count = Math.min(doc.numPages, MAX_PAGES)
  try {
    for (let n = 1; n <= count; n++) {
      const page = await doc.getPage(n)
      const text = await page.getTextContent()
      pages.add(page, text)
      const box = page.getViewport({ scale: 1 })
      ratios[n] = box.height / box.width
      boxes[n] = page.view
      // Marked content is excluded (the default), so item i is text-layer span i.
      paragraphs.push(...groupIntoParagraphs(n, text.items as PdfTextItem[]))
    }
  } catch (err) {
    return { problem: { kind: 'other', message: src ? describeLoadError(err, src, chrome.runtime.id).message : 'This PDF could not be read.' } }
  }

  const { skipPageNumbers } = await loadSettings()
  reopenOnChange(skipPageNumbers)
  // Search goes through all the text; only the reading leaves furniture out.
  const { items, spans } = buildPdfItems(skipPageNumbers ? withoutPageFurniture(paragraphs, (n) => boxes[n]!) : paragraphs)
  targets.setSpans(spans)
  /** The page of the sentence being read (search starts from it); null when nothing is. */
  let readingPage: number | null = null
  const search = new PdfSearch(pagesEl, pages, paragraphs, follow, () => readingPage)
  const thumbnails = new ThumbnailRenderer(doc)
  const more = doc.numPages > MAX_PAGES ? `Only the first ${MAX_PAGES} of ${doc.numPages} pages are read.` : ''

  return {
    view: {
      items,
      places: spans,
      targets,
      // The page count is part of the name because PDFs without their own ID can share a fingerprint.
      documentId: `${doc.fingerprints[0]}:${doc.numPages}`,
      noText: NO_TEXT_MESSAGE,
      notice: more ? { kind: 'partial', message: more } : undefined,
      controls: {
        skipsPageNumbers: true,
        pageCount: pages.pageCount,
        goToPage: (n) => pages.goToPage(n),
        setZoom: (z) => pages.setZoom(z),
        percentOf: (n) => pages.percentOf(n),
        onResize: (cb) => pages.onResize(cb),
        onPageInView: (cb) => pages.onPageInView(cb),
        thumbs: { draw: (n, canvas) => thumbnails.draw(n, canvas), ratio: (n) => ratios[n] ?? 1.3 },
        search: { search: (q) => search.search(q), step: (d) => search.step(d), close: () => search.close() },
      },
      startOf: (index) => {
        const span = spans[index]
        return span && pages.textDivsOf(span.page)?.[span.itemIndexes[0]!]
      },
      firstVisiblePage: (top) => pages.firstVisiblePage(top),
      highlight: (index, settings, follows) => {
        readingPage = spans[index]?.page ?? null
        return pages.highlight(index, spans[index], settings, follows)
      },
      drawWord: (index, from, to) => {
        const range = paragraphRange(spans[index], items[index]?.text ?? '', from, to)
        if (range) void pages.highlightWord(index, spans[index]!, range.from, range.to)
      },
      clearWord: () => pages.clearWord(),
      clear: () => {
        readingPage = null
        pages.clear()
      },
    },
  }
}

renderReader(document.getElementById('shell')!, pagesEl, { title: 'PDF', loading: 'Opening the PDF…', open })

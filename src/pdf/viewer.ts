// PDF viewer page (chrome-extension://<id>/src/pdf/viewer.html?src=<encoded URL>): downloads the PDF, extracts its
// text with PDF.js into sentences (pdf-text.ts), renders pages with canvas + text layer lazily (pages near the
// viewport, or on demand when a sentence on an unrendered page is reached), and highlights the text-layer spans of
// the sentence being read. The reader shell (reader-shell.tsx) hosts the header, cards and the player pill; hovering
// a sentence tints it and clicking it jumps there (sentence-pointer.ts). PDF.js and its worker are bundled with the
// extension: no remote code.
import '../ui-kit/tokens.css'
import '../ui-kit/components.css'
import '../reader/reader.css'
import './viewer.css'
import { getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy, type PDFPageProxy, type RenderTask } from 'pdfjs-dist'
import type { TextContent } from 'pdfjs-dist/types/src/display/api'
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { DEFAULT_SETTINGS, loadSettings, type Settings } from '../shared/settings'
import type { PlaybackState } from '../shared/types'
import { LiveCanvases, MAX_LIVE_CANVASES } from './page-cache'
import { describeLoadError, NO_TEXT_MESSAGE, parseSrc, pdfTitleFrom, settle } from './pdf-errors'
import { chromeNoticeDeps, loadError, loadErrorNoticeOrFallback, readFileUrl } from './file-access'
import { buildPdfItems, groupIntoParagraphs, type PdfParagraph, type PdfTextItem } from './pdf-text'
import { renderShell, type ReaderShellProps } from './reader-shell'
import { firstSentenceOnPage, type SentenceSpan } from './sentence-map'
import { SentenceTargets } from './sentence-pointer'

GlobalWorkerOptions.workerSrc = workerSrc

/** CSS pixels per PDF point. */
const SCALE = 1.5
/** v1: text is extracted from at most this many pages (all of them are rendered lazily). */
const MAX_PAGES = 2000
const READING = 'os-reading'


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

interface PageView {
  num: number
  el: HTMLElement
  text: TextContent
  textDivs: HTMLElement[] | null
  textLayer: Promise<HTMLElement[]> | null
  canvas: HTMLCanvasElement | null
  task: RenderTask | null
}

/**
 * The rendered pages and the reading highlight. Text layers are built once per page and kept (highlighting needs
 * them); canvases are drawn for pages near the viewport or being read and released again, least recently needed
 * first, beyond MAX_LIVE_CANVASES (page-cache.ts). A released page keeps its size (the page element is sized) and
 * redraws when it comes back near the viewport.
 */
class PdfPages {
  private views: PageView[] = []
  private lit: HTMLElement[] = []
  private seq = 0
  private observer: IntersectionObserver
  private near = new Set<number>()
  private reading: number | null = null
  private live = new LiveCanvases(MAX_LIVE_CANVASES)

  constructor(private container: HTMLElement, private doc: PDFDocumentProxy, private targets: SentenceTargets) {
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const num = Number((e.target as HTMLElement).dataset.page)
          if (e.isIntersecting) {
            this.near.add(num)
            void this.ensureRendered(num).catch(() => {})
          } else {
            this.near.delete(num)
          }
        }
      },
      { rootMargin: '800px 0px' },
    )
  }

  /** Adds a placeholder of the right size for each page; rendering waits until it nears the viewport. */
  add(page: PDFPageProxy, text: TextContent): void {
    const viewport = page.getViewport({ scale: SCALE })
    const el = document.createElement('div')
    el.className = 'os-page'
    el.dataset.page = String(page.pageNumber)
    el.setAttribute('aria-label', `Page ${page.pageNumber}`)
    el.style.width = `${Math.floor(viewport.width)}px`
    el.style.height = `${Math.floor(viewport.height)}px`
    el.style.setProperty('--total-scale-factor', String(viewport.scale * (viewport.userUnit || 1)))
    this.container.append(el)
    this.views[page.pageNumber] = { num: page.pageNumber, el, text, textDivs: null, textLayer: null, canvas: null, task: null }
    this.observer.observe(el)
  }

  /** Makes sure page `num` has its text layer and a canvas; resolves with its text-layer spans (item i = span i). */
  ensureRendered(num: number): Promise<HTMLElement[]> {
    const view = this.views[num]
    if (!view) return Promise.resolve([])
    this.ensureCanvas(view)
    view.textLayer ??= (async () => {
      const page = await this.doc.getPage(num)
      const viewport = page.getViewport({ scale: SCALE })
      const layer = document.createElement('div')
      layer.className = 'textLayer'
      view.el.append(layer)
      const textLayer = new TextLayer({ textContentSource: view.text, container: layer, viewport })
      await textLayer.render()
      view.textDivs = textLayer.textDivs
      this.targets.register(num, view.textDivs) // hover and click-to-jump
      view.el.dataset.rendered = 'true'
      return view.textDivs
    })()
    return view.textLayer
  }

  private ensureCanvas(view: PageView): void {
    const keep = new Set(this.near)
    if (this.reading !== null) keep.add(this.reading)
    keep.add(view.num)
    for (const n of this.live.use(view.num, keep)) this.releaseCanvas(n)
    if (view.canvas) return
    const canvas = document.createElement('canvas')
    canvas.setAttribute('aria-hidden', 'true')
    view.canvas = canvas
    view.el.prepend(canvas) // under the text layer
    view.el.dataset.canvas = 'live'
    void (async () => {
      const page = await this.doc.getPage(view.num)
      if (view.canvas !== canvas) return // released before it was drawn
      const viewport = page.getViewport({ scale: SCALE })
      const dpr = window.devicePixelRatio || 1
      canvas.width = Math.floor(viewport.width * dpr)
      canvas.height = Math.floor(viewport.height * dpr)
      canvas.style.width = `${Math.floor(viewport.width)}px`
      canvas.style.height = `${Math.floor(viewport.height)}px`
      view.task = page.render({ canvas, viewport, transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0] })
      await view.task.promise.catch(() => {}) // cancelled when released
      if (view.canvas === canvas) view.task = null
    })().catch(() => {})
  }

  /** Frees a page's canvas backing store and PDF.js page resources; the text layer stays. */
  private releaseCanvas(num: number): void {
    const view = this.views[num]
    if (!view?.canvas) return
    view.task?.cancel()
    view.task = null
    view.canvas.width = 0
    view.canvas.height = 0
    view.canvas.remove()
    view.canvas = null
    delete view.el.dataset.canvas
    void this.doc
      .getPage(num)
      .then((page) => page.cleanup())
      .catch(() => {})
  }

  clear(): void {
    this.seq++
    for (const el of this.lit) el.classList.remove(READING)
    this.lit = []
  }

  /** The first page (number) showing below `top` (the header's bottom edge); 1 when none does. */
  firstVisiblePage(top: number): number {
    const h = window.innerHeight
    for (const view of this.views) {
      if (!view) continue
      const r = view.el.getBoundingClientRect()
      if (r.bottom > top && r.top < h) return view.num
    }
    return 1
  }

  /** Highlights a sentence's spans (rendering its page first) and scrolls it into view when it is off-centre. */
  async highlight(span: SentenceSpan | undefined, s: Settings): Promise<void> {
    this.clear()
    if (!span || !s.highlight) return
    const seq = this.seq
    this.reading = span.page
    const divs = await this.ensureRendered(span.page).catch(() => [] as HTMLElement[])
    if (seq !== this.seq) return // a newer sentence (or a stop) came first
    this.lit = span.itemIndexes.map((i) => divs[i]).filter((el): el is HTMLElement => !!el)
    for (const el of this.lit) el.classList.add(READING)
    const first = this.lit[0]
    if (!first || !s.followScroll) return
    const r = first.getBoundingClientRect()
    const h = window.innerHeight
    if (r.top < h * 0.25 || r.bottom > h * 0.75) first.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
}

function errorState(s: Pick<Settings, 'voice' | 'speed'>, message: string): PlaybackState {
  return { status: 'error', index: 0, total: 0, voice: s.voice, speed: s.speed, error: { kind: 'no-text', message } }
}

const shellEl = document.getElementById('shell')!
const pagesEl = document.getElementById('pages')!

async function main(): Promise<void> {
  let pages: PdfPages | null = null
  let spans: SentenceSpan[] = []
  const targets = new SentenceTargets()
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
    onSentence: (index, s) => void pages?.highlight(spans[index], s),
    onIdle: () => pages?.clear(),
    pages: pagesEl,
    targets,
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

  pages = new PdfPages(pagesEl, doc, targets)
  const paras: PdfParagraph[] = []
  const count = Math.min(doc.numPages, MAX_PAGES)
  try {
    for (let n = 1; n <= count; n++) {
      const page = await doc.getPage(n)
      const text = await page.getTextContent()
      pages.add(page, text)
      // Marked content is excluded (the default), so item i is text-layer span i.
      paras.push(...groupIntoParagraphs(n, text.items as PdfTextItem[]))
    }
  } catch (err) {
    show({ notice: { kind: 'other', message: describeLoadError(err, src, chrome.runtime.id).message } })
    return
  }
  const built = buildPdfItems(paras)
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

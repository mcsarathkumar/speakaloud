// PDF viewer page (chrome-extension://<id>/src/pdf/viewer.html?src=<encoded URL>): downloads the PDF, extracts its
// text with PDF.js into sentences (pdf-text.ts), renders pages with canvas + text layer lazily (pages near the
// viewport, or on demand when a sentence on an unrendered page is reached), and highlights the text-layer spans of
// the sentence being read. PDF.js and its worker are bundled with the extension: no remote code.
import { getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist'
import type { TextContent } from 'pdfjs-dist/types/src/display/api'
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { PlaybackEvent } from '../shared/messages'
import { loadSettings, type Settings } from '../shared/settings'
import type { PlaybackState } from '../shared/types'
import { describeLoadError, NO_TEXT_MESSAGE, parseSrc } from './pdf-errors'
import { buildPdfItems, groupIntoParagraphs, type PdfParagraph, type PdfTextItem } from './pdf-text'
import { renderToolbar, type Notice, type ViewerToolbarProps } from './viewer-ui'
import { originPattern } from '../popup/pdf-action'

GlobalWorkerOptions.workerSrc = workerSrc

/** CSS pixels per PDF point. */
const SCALE = 1.5
/** v1: text is extracted from at most this many pages (all of them are rendered lazily). */
const MAX_PAGES = 2000
const READING = 'os-reading'

type Span = { page: number; itemIndexes: number[] }

function loadError(message: string): Error {
  return Object.assign(new Error(message), { name: 'LoadError' })
}

/** fetch() cannot read file: URLs; an extension page can with XHR once "Allow access to file URLs" is on. */
function readFileUrl(url: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('GET', url)
    xhr.responseType = 'arraybuffer'
    xhr.onload = () => {
      const buf = xhr.response as ArrayBuffer | null
      if ((xhr.status === 0 || xhr.status === 200) && buf && buf.byteLength > 0) resolve(new Uint8Array(buf))
      else reject(loadError(`Could not read ${url}`))
    }
    xhr.onerror = () => reject(loadError(`Could not read ${url}`))
    try {
      xhr.send()
    } catch {
      reject(loadError(`Could not read ${url}`))
    }
  })
}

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
  rendering: Promise<HTMLElement[]> | null
}

/** The rendered pages and the reading highlight. */
class PdfPages {
  private views: PageView[] = []
  private lit: HTMLElement[] = []
  private seq = 0
  private observer: IntersectionObserver

  constructor(private container: HTMLElement, private doc: PDFDocumentProxy) {
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) void this.ensureRendered(Number((e.target as HTMLElement).dataset.page)).catch(() => {})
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
    this.views[page.pageNumber] = { num: page.pageNumber, el, text, textDivs: null, rendering: null }
    this.observer.observe(el)
  }

  /** Renders page `num` (once) and resolves with its text-layer spans, indexed like the page's text items. */
  ensureRendered(num: number): Promise<HTMLElement[]> {
    const view = this.views[num]
    if (!view) return Promise.resolve([])
    view.rendering ??= (async () => {
      const page = await this.doc.getPage(num)
      const viewport = page.getViewport({ scale: SCALE })
      const dpr = window.devicePixelRatio || 1
      const canvas = document.createElement('canvas')
      canvas.width = Math.floor(viewport.width * dpr)
      canvas.height = Math.floor(viewport.height * dpr)
      canvas.style.width = `${Math.floor(viewport.width)}px`
      canvas.style.height = `${Math.floor(viewport.height)}px`
      canvas.setAttribute('aria-hidden', 'true')
      const layer = document.createElement('div')
      layer.className = 'textLayer'
      view.el.append(canvas, layer)
      const textLayer = new TextLayer({ textContentSource: view.text, container: layer, viewport })
      await textLayer.render()
      view.textDivs = textLayer.textDivs
      view.el.dataset.rendered = 'true'
      await page.render({ canvas, viewport, transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0] }).promise.catch(() => {})
      return view.textDivs
    })()
    return view.rendering
  }

  clear(): void {
    this.seq++
    for (const el of this.lit) el.classList.remove(READING)
    this.lit = []
  }

  /** Highlights a sentence's spans (rendering its page first) and scrolls it into view when it is off-centre. */
  async highlight(span: Span | undefined, s: Settings): Promise<void> {
    this.clear()
    if (!span || !s.highlight) return
    const seq = this.seq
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

function errorState(s: Settings, message: string): PlaybackState {
  return { status: 'error', index: 0, total: 0, voice: s.voice, speed: s.speed, error: { kind: 'no-text', message } }
}

async function main(): Promise<void> {
  const toolbarEl = document.getElementById('toolbar')!
  const pagesEl = document.getElementById('pages')!
  let pages: PdfPages | null = null
  let spans: Span[] = []
  const props: ViewerToolbarProps = {
    tabId: null,
    items: null,
    notice: { kind: 'loading', message: 'Opening the PDF…' },
    localState: null,
    onSentence: (index, s) => void pages?.highlight(spans[index], s),
    onIdle: () => pages?.clear(),
  }
  const show = (patch: Partial<ViewerToolbarProps>) => {
    Object.assign(props, patch)
    renderToolbar(toolbarEl, { ...props })
  }
  show({})

  const tabId = (await chrome.tabs.getCurrent().catch(() => undefined))?.id ?? null
  show({ tabId })
  const src = parseSrc(new URLSearchParams(location.search).get('src'))
  if (!src) {
    show({ notice: { kind: 'invalid', message: 'No PDF to open: the address is missing or not an http, https or file URL.' } })
    return
  }
  document.title = `${decodeURIComponent(src.pathname.split('/').pop() || src.host)} – openspeech_phonon`

  let doc: PDFDocumentProxy
  try {
    const data = await loadBytes(src)
    doc = await getDocument({ data, useWasm: false }).promise
  } catch (err) {
    const e = describeLoadError(err, src, chrome.runtime.id)
    const notice: Notice = { kind: e.kind, message: e.message, detail: e.detail }
    const pattern = originPattern(src.href)
    if (e.kind === 'network' && pattern) {
      notice.action = {
        label: `Allow access to ${src.host}`,
        run: () => {
          chrome.permissions.request({ origins: [pattern] }).then((ok) => ok && location.reload()).catch(() => {})
        },
      }
    }
    show({ notice })
    return
  }

  pages = new PdfPages(pagesEl, doc)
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

  if (built.items.length === 0) {
    // Nothing to read: say so here and to any open popup, without starting the reader (Review Focus 2).
    const state = errorState(await loadSettings(), NO_TEXT_MESSAGE)
    show({ notice: { kind: 'no-text', message: NO_TEXT_MESSAGE }, localState: state })
    chrome.runtime.sendMessage({ type: 'evt/state', state, sourceTabId: tabId } satisfies PlaybackEvent).catch(() => {})
    return
  }
  const more = doc.numPages > MAX_PAGES ? ` Only the first ${MAX_PAGES} of ${doc.numPages} pages are read.` : ''
  show({ items: built.items, notice: more ? { kind: 'partial', message: more.trim() } : null })
}

void main()

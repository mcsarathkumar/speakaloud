// The PDF viewer's pages: lazily rendered canvases and text layers, the reading highlight, zoom and go to page.
// Scrolling to the sentence being read goes through FollowScroll, so it never counts as the user's.
import { TextLayer, type PDFDocumentProxy, type PDFPageProxy, type RenderTask } from 'pdfjs-dist'
import type { TextContent } from 'pdfjs-dist/types/src/display/api'
import type { Settings } from '../../shared/settings'
import type { FollowScroll } from '../../highlight/follow-scroll'
import { canvasRatio, LiveCanvases, liveCanvasLimit } from './page-cache'
import type { PdfSentenceSpan } from '../../formats/pdf/pdf-items'
import type { SentenceSpan } from '../../formats/pdf/sentence-map'
import { headerBottom, PageTracker, resizeInPlace } from '../../reader/page-scroll'
import { setBand, type BandPart } from '../../highlight/sentence-bands'
import { bandParts, type SentenceTargets } from './sentences'
import { sentenceParts } from '../../formats/pdf/text-offsets'
import { CSS_PER_PT, scaleFor, type Zoom } from '../../reader/zoom'

/** How long the window must keep its width before "Fit" redraws the pages. */
const RESIZE_MS = 100
const READING = 'os-reading'

interface PageView {
  num: number
  el: HTMLElement
  page: PDFPageProxy
  /** The page's width in points, and the CSS pixels per point it is drawn at. */
  width: number
  scale: number
  text: TextContent
  textDivs: HTMLElement[] | null
  textLayer: Promise<HTMLElement[]> | null
  canvas: HTMLCanvasElement | null
  task: RenderTask | null
}

/**
 * The rendered pages and the reading highlight. Text layers are built once per page and kept (highlighting needs
 * them); canvases are drawn for pages near the viewport or being read and released again, least recently needed
 * first, beyond what page-cache.ts allows for their size. A released page keeps its size (the page element is sized) and
 * redraws when it comes back near the viewport.
 */
export class PdfPages {
  private views: PageView[] = []
  private lit: HTMLElement[] = []
  private seq = 0
  private wordSeq = 0
  /** The sentence whose word box is shown (or being drawn). */
  private wordOf: number | null = null
  private observer: IntersectionObserver
  private near = new Set<number>()
  private reading: number | null = null
  private live = new LiveCanvases()
  private zoom: Zoom = 'fit'
  private browserZoom = 1
  private readonly resizeListeners = new Set<() => void>()
  /** What the reading band and the word box show, to draw them again at a new size. */
  private band: { parts: BandPart[]; sentence: number } | null = null
  private word: { parts: BandPart[]; sentence: number } | null = null
  private tracker = new PageTracker(() => this.container.children) // only the page elements are in it
  private resizeTimer: ReturnType<typeof setTimeout> | undefined
  /** Search (pages/pdf/search.ts) draws its matches: on a page whose text layer is ready (`num`), and on all after a zoom. */
  onLayout: ((num?: number) => void) | null = null

  constructor(
    private container: HTMLElement,
    private doc: PDFDocumentProxy,
    private targets: SentenceTargets,
    private follow: FollowScroll,
  ) {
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
    // "Fit" follows the room the pages have (a window resize).
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(() => {
        clearTimeout(this.resizeTimer)
        this.resizeTimer = setTimeout(() => this.relayout(), RESIZE_MS)
      }).observe(container)
    }
  }

  /** Adds a placeholder of the right size for each page; rendering waits until it nears the viewport. */
  add(page: PDFPageProxy, text: TextContent): void {
    const el = document.createElement('div')
    el.className = 'os-page'
    el.dataset.page = String(page.pageNumber)
    el.setAttribute('aria-label', `Page ${page.pageNumber}`)
    this.container.append(el)
    const { width } = page.getViewport({ scale: 1 })
    const view: PageView = { num: page.pageNumber, el, page, width, scale: 0, text, textDivs: null, textLayer: null, canvas: null, task: null }
    this.views[page.pageNumber] = view
    this.size(view, this.room())
    this.observer.observe(el)
  }

  /** The width the pages have inside the container's padding. */
  private room(): number {
    const style = getComputedStyle(this.container)
    const css = this.container.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)
    return css * this.browserZoom // the room at 100%, so that "Fit" does not undo the browser's zoom
  }

  setBrowserZoom(factor: number): void {
    this.browserZoom = factor
    this.relayout()
  }

  /** Sizes the page element (and with it the text layer) for the current zoom. */
  private size(view: PageView, room: number): void {
    view.scale = scaleFor(this.zoom, view.width, room)
    const viewport = view.page.getViewport({ scale: view.scale })
    view.el.style.width = `${Math.floor(viewport.width)}px`
    view.el.style.height = `${Math.floor(viewport.height)}px`
    view.el.style.setProperty('--total-scale-factor', String(viewport.scale * (viewport.userUnit || 1)))
  }

  get pageCount(): number {
    return this.views.length ? this.views.length - 1 : 0
  }

  /** Calls `cb` with the page in view now and whenever it changes; returns the unsubscribe. */
  onPageInView(cb: (page: number) => void): () => void {
    return this.tracker.subscribe(cb)
  }

  /** Puts page `num`'s top under the header (reader/shell.css: scroll-margin-top). The user's own scroll, not following. */
  goToPage(num: number): void {
    const page = Math.min(Math.max(1, num), this.pageCount)
    const view = this.views[page]
    if (!view) return
    this.follow.userScroll()
    view.el.scrollIntoView({ block: 'start', behavior: 'instant' })
    this.tracker.pin(page)
  }

  percentOf(num: number): number {
    return Math.round(((this.views[num]?.scale ?? CSS_PER_PT) / CSS_PER_PT) * 100)
  }

  onResize(cb: () => void): () => void {
    this.resizeListeners.add(cb)
    return () => void this.resizeListeners.delete(cb)
  }

  setZoom(zoom: Zoom): void {
    this.zoom = zoom
    this.relayout()
  }

  /**
   * Resizes the pages for the zoom and the room there is, keeping the page at the top of the view in place, and draws
   * the canvases and bands again. A sentence being read that was on screen stays on screen.
   */
  private relayout(): void {
    const room = this.room()
    const views = this.views.filter((v) => !!v)
    if (views.every((v) => scaleFor(this.zoom, v.width, room) === v.scale)) return
    const anchor = views[this.firstVisiblePage(headerBottom()) - 1]!.el
    resizeInPlace(anchor, this.lit[0], this.follow, () => {
      for (const v of views) this.size(v, room)
    })
    this.redraw()
    this.tracker.refresh()
    for (const cb of this.resizeListeners) cb()
  }

  /** New canvases for the pages in or near view (others redraw when they come near), and the bands again. */
  private redraw(): void {
    for (const num of this.live.pages()) {
      this.releaseCanvas(num)
      this.live.drop(num)
      if (this.near.has(num) || num === this.reading) this.ensureCanvas(this.views[num]!)
    }
    this.targets.relayout() // clears the hover tint
    if (this.band) setBand(this.container, 'reading', this.band.parts, this.band.sentence)
    if (this.word) setBand(this.container, 'word', this.word.parts, this.word.sentence)
    this.onLayout?.()
  }

  /** Page `num`'s text-layer spans (span i = item i), or null until its text layer is built. */
  textDivsOf = (num: number): HTMLElement[] | null => this.views[num]?.textDivs ?? null

  /** Makes sure page `num` has its text layer and a canvas; resolves with its text-layer spans (item i = span i). */
  ensureRendered(num: number): Promise<HTMLElement[]> {
    const view = this.views[num]
    if (!view) return Promise.resolve([])
    this.ensureCanvas(view)
    view.textLayer ??= (async () => {
      const page = await this.doc.getPage(num)
      const viewport = page.getViewport({ scale: view.scale })
      const layer = document.createElement('div')
      layer.className = 'textLayer'
      view.el.append(layer)
      const textLayer = new TextLayer({ textContentSource: view.text, container: layer, viewport })
      await textLayer.render()
      view.textDivs = textLayer.textDivs
      this.targets.register(num, view.textDivs) // hover and click-to-jump
      view.el.dataset.rendered = 'true'
      this.onLayout?.(num)
      return view.textDivs
    })()
    return view.textLayer
  }

  private ensureCanvas(view: PageView): void {
    const keep = new Set(this.near)
    if (this.reading !== null) keep.add(this.reading)
    keep.add(view.num)
    const size = view.page.getViewport({ scale: view.scale })
    this.live.maxLive = liveCanvasLimit(size.width * size.height * (window.devicePixelRatio || 1) ** 2)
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
      const viewport = page.getViewport({ scale: view.scale })
      const ratio = canvasRatio(viewport.width, viewport.height, window.devicePixelRatio || 1)
      canvas.width = Math.floor(viewport.width * ratio)
      canvas.height = Math.floor(viewport.height * ratio)
      canvas.style.width = `${Math.floor(viewport.width)}px`
      canvas.style.height = `${Math.floor(viewport.height)}px`
      view.task = page.render({ canvas, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] })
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

  /** Removes the reading band and the word box (kept when it belongs to sentence `keepWordOf`, highlighted again). */
  clear(keepWordOf?: number): void {
    this.seq++
    for (const el of this.lit) el.classList.remove(READING)
    this.lit = []
    this.band = null
    setBand(this.container, 'reading', [])
    if (keepWordOf === undefined || keepWordOf !== this.wordOf) this.clearWord()
  }

  /** Removes the estimated word box. */
  clearWord(): void {
    this.wordSeq++
    this.wordOf = null
    this.word = null
    setBand(this.container, 'word', [])
  }

  /**
   * Shows the estimated current word of sentence `index`: the characters [from, to) of its paragraph text. Never
   * scrolls. Dropped when another sentence is highlighted, or the highlight cleared, before the page is rendered.
   */
  async highlightWord(index: number, span: PdfSentenceSpan, from: number, to: number): Promise<void> {
    const ranges = span.source?.para.ranges
    if (!ranges) return
    const seq = ++this.wordSeq
    this.wordOf = index
    const divs = await this.ensureRendered(span.page).catch(() => [] as HTMLElement[])
    if (seq !== this.wordSeq) return
    const parts = sentenceParts(ranges, from, to)
    this.word = { parts: bandParts({ page: span.page, itemIndexes: parts.map((x) => x.itemIndex), parts }, divs), sentence: index }
    setBand(this.container, 'word', this.word.parts, index)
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

  /**
   * Highlights sentence `index` (its `span`; rendering its page first): the band over exactly its characters, the
   * os-reading class on its spans. When `follow` (follow-scroll is not paused by the user), scrolls it into view if it
   * is off-centre.
   */
  async highlight(index: number, span: SentenceSpan | undefined, s: Settings, follow: boolean): Promise<void> {
    this.clear(s.highlight ? index : undefined) // the same sentence again (a repeated evt/sentence) keeps its word box
    if (!span || !s.highlight) return
    const seq = this.seq
    this.reading = span.page
    const divs = await this.ensureRendered(span.page).catch(() => [] as HTMLElement[])
    if (seq !== this.seq) return // a newer sentence (or a stop) came first
    this.lit = span.itemIndexes.map((i) => divs[i]).filter((el): el is HTMLElement => !!el)
    for (const el of this.lit) el.classList.add(READING)
    this.band = { parts: bandParts(span, divs), sentence: index }
    setBand(this.container, 'reading', this.band.parts, index)
    const first = this.lit[0]
    if (!first || !s.followScroll || !follow || this.follow.paused) return // paused while the page was rendering
    const r = first.getBoundingClientRect()
    const h = window.innerHeight
    if (r.top < h * 0.25 || r.bottom > h * 0.75) this.follow.scrollIntoView(first)
  }
}

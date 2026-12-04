// The PDF viewer's pages: lazily rendered canvases and text layers, and the reading highlight (moved out of
// viewer.ts). Scrolling to the sentence being read goes through FollowScroll, so it never counts as the user's.
import { TextLayer, type PDFDocumentProxy, type PDFPageProxy, type RenderTask } from 'pdfjs-dist'
import type { TextContent } from 'pdfjs-dist/types/src/display/api'
import type { Settings } from '../shared/settings'
import type { FollowScroll } from './follow-scroll'
import { LiveCanvases, MAX_LIVE_CANVASES } from './page-cache'
import type { PdfSentenceSpan } from './pdf-items'
import type { SentenceSpan } from './sentence-map'
import { bandParts, setBand } from './sentence-bands'
import type { SentenceTargets } from './sentence-pointer'
import { sentenceParts } from './text-offsets'

/** CSS pixels per PDF point. */
const SCALE = 1.5
const READING = 'os-reading'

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
  private live = new LiveCanvases(MAX_LIVE_CANVASES)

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

  /** Removes the reading band and the word box (kept when it belongs to sentence `keepWordOf`, highlighted again). */
  clear(keepWordOf?: number): void {
    this.seq++
    for (const el of this.lit) el.classList.remove(READING)
    this.lit = []
    setBand(this.container, 'reading', [])
    if (keepWordOf === undefined || keepWordOf !== this.wordOf) this.clearWord()
  }

  /** Removes the estimated word box. */
  clearWord(): void {
    this.wordSeq++
    this.wordOf = null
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
    setBand(this.container, 'word', bandParts({ page: span.page, itemIndexes: parts.map((x) => x.itemIndex), parts }, divs), index)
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
    setBand(this.container, 'reading', bandParts(span, divs), index)
    const first = this.lit[0]
    if (!first || !s.followScroll || !follow || this.follow.paused) return // paused while the page was rendering
    const r = first.getBoundingClientRect()
    const h = window.innerHeight
    if (r.top < h * 0.25 || r.bottom > h * 0.75) this.follow.scrollIntoView(first)
  }
}

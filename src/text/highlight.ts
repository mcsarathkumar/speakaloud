const NAME = 'openspeech-reading'
const STYLE_ID = 'openspeech-highlight-style'

interface HighlightRegistry { set(name: string, h: unknown): void; delete(name: string): void }
type HighlightCtor = new (...ranges: Range[]) => unknown

/** Highlights the sentence being read via the CSS Custom Highlight API. A no-op where unsupported (e.g. jsdom). */
export class Highlighter {
  private registry?: HighlightRegistry
  private HighlightCls?: HighlightCtor

  constructor(private win: Window = window, private opts: { followScroll: boolean } = { followScroll: true }) {
    const w = win as unknown as { CSS?: { highlights?: HighlightRegistry }; Highlight?: HighlightCtor }
    if (w.CSS?.highlights && typeof w.Highlight === 'function') {
      this.registry = w.CSS.highlights
      this.HighlightCls = w.Highlight
      this.injectStyle()
    }
  }

  private injectStyle(): void {
    try {
      const doc = this.win.document
      if (doc.getElementById(STYLE_ID)) return
      const style = doc.createElement('style')
      style.id = STYLE_ID
      style.textContent = `::highlight(${NAME}) { background-color: rgba(255, 213, 79, 0.55); color: inherit; }`
      ;(doc.head ?? doc.documentElement).appendChild(style)
    } catch { /* styling is best effort */ }
  }

  show(range: Range | undefined): void {
    try {
      if (!this.registry || !this.HighlightCls) return
      if (!range || range.collapsed || !range.startContainer.isConnected || !range.endContainer.isConnected) {
        this.clear()
        return
      }
      this.registry.set(NAME, new this.HighlightCls(range))
      if (this.opts.followScroll) this.follow(range)
    } catch { /* never break playback over highlighting */ }
  }

  clear(): void {
    try { this.registry?.delete(NAME) } catch { /* ignore */ }
  }

  private follow(range: Range): void {
    const r = range.getBoundingClientRect()
    if (!r.top && !r.bottom && !r.left && !r.right) return // no layout
    const vh = this.win.innerHeight
    if (r.top >= vh * 0.2 && r.bottom <= vh * 0.8) return
    const el = range.startContainer.nodeType === 1 ? (range.startContainer as Element) : range.startContainer.parentElement
    el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
  }
}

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

  /** Highlights all the ranges of one sentence; ranges whose text left the page are left out. */
  show(ranges: Range[] | undefined): void {
    try {
      if (!this.registry || !this.HighlightCls) return
      const live = (ranges ?? []).filter((r) => !r.collapsed && r.startContainer.isConnected && r.endContainer.isConnected)
      if (!live.length) {
        this.clear()
        return
      }
      this.registry.set(NAME, new this.HighlightCls(...live))
      if (this.opts.followScroll) this.follow(live[0]!, live[live.length - 1]!)
    } catch { /* never break playback over highlighting */ }
  }

  clear(): void {
    try { this.registry?.delete(NAME) } catch { /* ignore */ }
  }

  private follow(first: Range, last: Range): void {
    const a = first.getBoundingClientRect()
    const b = last === first ? a : last.getBoundingClientRect()
    if (![a, b].some((r) => r.top || r.bottom || r.left || r.right)) return // no layout
    const vh = this.win.innerHeight
    if (a.top >= vh * 0.2 && b.bottom <= vh * 0.8) return
    const el = first.startContainer.nodeType === 1 ? (first.startContainer as Element) : first.startContainer.parentElement
    el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
  }
}

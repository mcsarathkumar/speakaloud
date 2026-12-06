// Draws page thumbnails with PDF.js, one at a time, for the thumbnails panel (Thumbnails.tsx). A thumbnail is asked for
// only while it is near the panel's viewport and let go when it is not: a job still waiting is dropped, one being
// drawn is cancelled, and the canvas is emptied. The main document's canvases have their own budget (page-cache.ts).
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist'

/** A thumbnail's width in CSS pixels. */
export const THUMB_WIDTH = 130

interface Job {
  num: number
  canvas: HTMLCanvasElement
  page: PDFPageProxy | null
  task: RenderTask | null
  dead: boolean
}

export class ThumbnailRenderer {
  private queue: Job[] = []
  private running: Job | null = null

  constructor(private doc: Pick<PDFDocumentProxy, 'getPage'>) {}

  /** Draws page `num` into `canvas` when its turn comes; the returned function lets go of it (cancels, empties the canvas). */
  draw(num: number, canvas: HTMLCanvasElement): () => void {
    const job: Job = { num, canvas, page: null, task: null, dead: false }
    this.queue.push(job)
    this.pump()
    return () => {
      job.dead = true
      this.queue = this.queue.filter((j) => j !== job)
      job.task?.cancel()
      canvas.width = 0
      canvas.height = 0
      delete canvas.dataset.drawn
      job.page?.cleanup() // deferred by PDF.js while the page is being drawn (here, or by the main viewer)
    }
  }

  private pump(): void {
    if (this.running) return
    const job = this.queue.shift()
    if (!job) return
    this.running = job
    void this.run(job)
      .catch(() => {}) // cancelled, or a page that cannot be drawn: it stays blank
      .finally(() => {
        this.running = null
        this.pump()
      })
  }

  private async run(job: Job): Promise<void> {
    const page = await this.doc.getPage(job.num)
    job.page = page
    if (job.dead) {
      page.cleanup()
      return
    }
    const ratio = window.devicePixelRatio || 1
    const viewport = page.getViewport({ scale: (THUMB_WIDTH * ratio) / page.getViewport({ scale: 1 }).width })
    job.canvas.width = Math.floor(viewport.width)
    job.canvas.height = Math.floor(viewport.height)
    job.task = page.render({ canvas: job.canvas, viewport })
    try {
      await job.task.promise
      if (!job.dead) job.canvas.dataset.drawn = 'true'
    } finally {
      page.cleanup() // the page's resources are not kept for a thumbnail
    }
  }
}

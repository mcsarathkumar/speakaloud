// EPUB reader page (src/viewers/book/viewer.html?book=<id>): a file opened from the reader's home page. The chapters are one
// scroll of our own elements (render.ts: a book is untrusted HTML), their sentences are wrapped (sentences.ts), and
// the PDF reader's shell does the rest: header, player, settings, highlight, keys.
import '../../ui-kit/tokens.css'
import '../../ui-kit/components.css'
import '../../reader/reader.css'
import '../../reader/viewer.css'
import './book.css'
import { openBook } from '../../library/book-store'
import { createListeningPlace } from '../../reader/listening-place'
import { FollowScroll } from '../../reader/follow-scroll'
import { renderShell, type ReaderShellProps } from '../../reader/reader-shell'
import { settle } from '../../formats/pdf/pdf-errors'
import { DEFAULT_SETTINGS, loadSettings } from '../../shared/settings'
import type { PlaybackState } from '../../shared/types'
import { readPackage } from '../../formats/epub/package'
import { EpubPages } from './pages'
import { renderChapter } from '../../formats/safe-html'
import { EpubSearch } from './search'
import { BookSentences } from './sentences'
import { openZip, type Zip } from '../../formats/zip'

const shellEl = document.getElementById('shell')!
const pagesEl = document.getElementById('pages')!

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp' }

/** Shows the book's pictures as blob: addresses, each unpacked once. An svg shown this way runs nothing. */
function pictures(zip: Zip): (img: HTMLImageElement, path: string) => void {
  const urls = new Map<string, Promise<string>>()
  return (img, path) => {
    let url = urls.get(path)
    if (!url) {
      const type = MIME[path.split('.').pop()!.toLowerCase()] ?? ''
      url = zip.read(path).then((data) => URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type })))
      urls.set(path, url)
    }
    img.loading = 'lazy'
    url.then((u) => void (img.src = u), () => img.remove())
  }
}

const noText = (message: string, voice: string, speed: number): PlaybackState => ({ status: 'error', index: 0, total: 0, voice, speed, error: { kind: 'no-text', message } })

let shown: ((patch: Partial<ReaderShellProps>) => void) | null = null

async function main(): Promise<void> {
  const sentences = new BookSentences()
  const follow = new FollowScroll()
  let pages: EpubPages | null = null
  const place = createListeningPlace({
    spans: () => sentences.spans,
    startOf: (index) => sentences.elementsOf(index)[0],
    firstVisiblePage: (top) => pages?.firstVisiblePage(top) ?? 1,
    follow,
  })
  const props: ReaderShellProps = {
    title: 'EPUB',
    tabId: null,
    items: null,
    notice: { kind: 'loading', message: 'Opening the book…' },
    localState: null,
    startIndexForPlay: () => (pages ? place.startIndex() : 0),
    onSentence: (index, s, follows) => {
      if (!pages) return
      place.remember(index)
      pages.highlight(index, s, follows)
    },
    onIdle: () => pages?.clear(),
    spanAt: (index) => sentences.spans[index],
    drawWord: (index, _span, from, to) => pages?.highlightWord(index, from, to),
    clearWord: () => pages?.clearWord(),
    pages: pagesEl,
    targets: sentences,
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
  const bookId = new URLSearchParams(location.search).get('book')
  const file = bookId ? await openBook(bookId) : null
  if (!file) {
    show({ notice: { kind: 'invalid', message: 'This book is not in the recent books. Open it again from the reader.' } })
    return
  }
  document.title = `${file.name} – openspeech_phonon`
  show({ title: file.name })

  let contents: Awaited<ReturnType<typeof readPackage>>
  try {
    const zip = openZip(new Uint8Array(await file.data.arrayBuffer()))
    contents = await readPackage(zip)
    const image = pictures(zip)
    for (const [i, path] of contents.chapters.entries()) {
      const chapter = document.createElement('div')
      chapter.className = 'os-page os-chapter'
      chapter.dataset.page = String(i + 1)
      renderChapter(await zip.text(path), chapter, { path, chapters: contents.chapters, image })
      pagesEl.append(chapter)
      sentences.add(chapter, i + 1)
    }
  } catch (err) {
    show({ notice: { kind: 'other', message: err instanceof Error ? err.message : 'This book could not be read.' } })
    return
  }
  const title = contents.title || file.name
  document.title = `${title} – openspeech_phonon`

  const view = new EpubPages(pagesEl, sentences, follow)
  pages = view
  // Links inside the book (its contents page, notes) scroll; they have no address.
  pagesEl.addEventListener('click', (e) => {
    const link = (e.target as Element).closest<HTMLElement>('a[data-chapter]')
    if (!link) return
    e.preventDefault()
    view.goTo(Number(link.dataset.chapter) + 1, link.dataset.target ?? null)
  })
  const search = new EpubSearch(pagesEl, sentences, follow, (top) => view.firstVisiblePage(top))
  show({
    title,
    view: {
      pageCount: view.pageCount,
      unit: 'Chapter',
      fit: { text: 'Reset', label: 'Reset text size' },
      goToPage: (n) => view.goToPage(n),
      setZoom: (z) => view.setZoom(z),
      percentOf: () => view.percentOf(),
      onResize: (cb) => view.onResize(cb),
      onPageInView: (cb) => view.onPageInView(cb),
      contents: { entries: contents.toc, go: (i) => view.goTo(contents.toc[i]!.chapter + 1, contents.toc[i]!.anchor) },
      search,
    },
  })
  if (sentences.items.length === 0) {
    const message = 'This book has no text to read (it may be scanned pictures).'
    const s = await loadSettings()
    show({ notice: { kind: 'no-text', message }, localState: noText(message, s.voice, s.speed) })
    return
  }
  // Before the items are shown, so that Auto-Play starts from the restored place too.
  const at = await place.open(`epub:${bookId}`)
  if (at !== null) {
    view.highlight(at, { ...(await loadSettings()), highlight: true }, false)
    place.reveal(at)
  }
  show({ items: sentences.items, notice: null })
}

void settle(main, (message) => {
  shown?.({ notice: null, localState: noText(message, DEFAULT_SETTINGS.voice, DEFAULT_SETTINGS.speed) })
})

// Book reader page (viewer.html?book=<id>): a file opened from the reader's home page, as flowing text. Its format
// gives the sections (src/formats); here they become one scroll of elements whose sentences are wrapped
// (sentences.ts). Everything around them (header, player, resume, errors) is the shared reader (Reader.tsx).
import '../../ui/kit/tokens.css'
import '../../ui/kit/components.css'
import '../../reader/player/player.css'
import '../../reader/screen.css'
import './book.css'
import { FORMATS, formatOf, type Format } from '../../formats/registry'
import type { BookDocument } from '../../formats/types'
import { openBook } from '../../library/book-store'
import { renderReader } from '../../reader/Reader'
import type { OpenContext, ReaderView } from '../../reader/source'
import type { Notice } from '../../reader/notice'
import { LOADERS } from './loaders'
import { BookPages } from './pages'
import { BookSearch } from './search'
import { BookSentences } from './sentences'

const pagesEl = document.getElementById('pages')!

const problem = (kind: string, message: string): { problem: Notice } => ({ problem: { kind, message } })

async function open({ follow, setTitle }: OpenContext): Promise<{ view: ReaderView } | { problem: Notice }> {
  const id = new URLSearchParams(location.search).get('book')
  const file = id ? await openBook(id) : null
  const format: Format | null = file && formatOf(file.name)
  if (!file || !format || format === 'pdf') return problem('invalid', 'This file is not in the recent books. Open it again from the reader.')
  setTitle(file.name)

  const sentences = new BookSentences()
  let book: BookDocument
  try {
    const load = await LOADERS[format]()
    book = await load(new Uint8Array(await file.data.arrayBuffer()))
    for (const [i, section] of book.sections.entries()) {
      const element = document.createElement('div')
      element.className = 'os-page os-chapter'
      element.dataset.page = String(i + 1)
      pagesEl.append(element)
      await section.render(element)
      sentences.add(element, i + 1)
    }
  } catch (err) {
    return problem('other', err instanceof Error ? err.message : 'This file could not be read.')
  }
  if (book.title) setTitle(book.title)

  const pages = new BookPages(pagesEl, sentences, follow)
  // Links inside the document (its contents page, notes) scroll; they have no address.
  pagesEl.addEventListener('click', (e) => {
    const link = (e.target as Element).closest<HTMLElement>('a[data-chapter]')
    if (!link) return
    e.preventDefault()
    pages.goTo(Number(link.dataset.chapter) + 1, link.dataset.target ?? null)
  })
  const search = new BookSearch(pagesEl, sentences, follow, (top) => pages.firstVisiblePage(top))
  const { toc } = book

  return {
    view: {
      items: sentences.items,
      places: sentences.places,
      targets: sentences,
      // The prefix is what EPUB places were already saved under.
      documentId: `${format}:${id}`,
      noText: 'This file has no text to read (it may be scanned pictures).',
      controls: {
        pageCount: pages.pageCount,
        unit: FORMATS[format].unit ?? 'Section',
        fit: { text: 'Reset', label: 'Reset text size' },
        goToPage: (n) => pages.goToPage(n),
        setZoom: (z) => pages.setZoom(z),
        percentOf: () => pages.percentOf(),
        onResize: (cb) => pages.onResize(cb),
        onPageInView: (cb) => pages.onPageInView(cb),
        contents: { entries: toc, go: (i) => pages.goTo(toc[i]!.section + 1, toc[i]!.anchor) },
        search,
      },
      startOf: (index) => sentences.elementsOf(index)[0],
      firstVisiblePage: (top) => pages.firstVisiblePage(top),
      highlight: (index, settings, follows) => pages.highlight(index, settings, follows),
      drawWord: (index, from, to) => pages.highlightWord(index, from, to),
      clearWord: () => pages.clearWord(),
      clear: () => pages.clear(),
    },
  }
}

renderReader(document.getElementById('shell')!, pagesEl, { title: 'Book', loading: 'Opening the file…', open })

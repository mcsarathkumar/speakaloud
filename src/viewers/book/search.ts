// Search in the book: the same matching as the PDF reader (search.ts) over the paragraphs, drawn over the sentences.
import { headerBottom } from '../../reader/page-scroll'
import type { FollowScroll } from '../../reader/follow-scroll'
import { findMatches, nearestMatch, type Match } from '../../reader/search'
import type { SearchState } from '../../formats/pdf/search-bands'
import { clearBands, setPageBands, type BandPart } from '../../reader/sentence-bands'
import type { SearchNav } from '../../reader/SearchBar'
import type { BookSentences } from './sentences'

interface Paragraph {
  page: number
  text: string
  itemIndexes: number[]
  /** Each sentence in the paragraph's text and where it starts. */
  sentences: { index: number; at: number }[]
}

export function paragraphsOf(book: Pick<BookSentences, 'items' | 'spans'>): Paragraph[] {
  const out: Paragraph[] = []
  let last = -1
  for (const item of book.items) {
    if (item.paragraph !== last) out.push({ page: book.spans[item.id]!.page, text: '', itemIndexes: [], sentences: [] })
    last = item.paragraph
    const p = out[out.length - 1]!
    if (p.text) p.text += ' '
    p.sentences.push({ index: item.id, at: p.text.length })
    p.text += item.text
  }
  return out
}

export class EpubSearch implements SearchNav {
  private paragraphs: Paragraph[]
  private matches: Match[] = []
  private at = -1

  constructor(
    private root: HTMLElement,
    private book: BookSentences,
    private follow: Pick<FollowScroll, 'userScroll'>,
    private visiblePage: (top: number) => number,
  ) {
    this.paragraphs = paragraphsOf(book)
    book.onChange(() => this.draw()) // a new text size moves the words
  }

  search(query: string): SearchState {
    this.matches = findMatches(this.paragraphs, query)
    this.at = this.matches.length ? nearestMatch(this.matches, this.visiblePage(headerBottom())) : -1
    this.draw()
    this.reveal()
    return this.state()
  }

  step(dir: 1 | -1): SearchState {
    const n = this.matches.length
    if (n) {
      this.at = (this.at + dir + n) % n
      this.draw()
      this.reveal()
    }
    return this.state()
  }

  close(): void {
    this.matches = []
    this.at = -1
    this.draw()
  }

  private state(): SearchState {
    return { count: this.matches.length, current: this.matches.length ? this.at + 1 : 0 }
  }

  private parts(m: Match): BandPart[] {
    return this.paragraphs[m.para]!.sentences.flatMap(({ index, at }) => {
      const length = this.book.items[index]!.text.length
      const from = Math.max(0, m.start - at)
      const to = Math.min(length, m.end - at)
      return to > from ? this.book.partsWithin(index, from, to) : []
    })
  }

  private draw(): void {
    clearBands(this.root, 'search')
    clearBands(this.root, 'search-current')
    const pages = new Map<HTMLElement, [BandPart[][], BandPart[][]]>()
    this.matches.forEach((m, i) => {
      const parts = this.parts(m)
      const page = parts[0]?.el.closest<HTMLElement>('.os-page')
      if (!page) return
      const sets = pages.get(page) ?? [[], []]
      sets[i === this.at ? 1 : 0].push(parts)
      pages.set(page, sets)
    })
    for (const [page, [others, current]] of pages) setPageBands(page, [['search', others], ['search-current', current]])
  }

  private reveal(): void {
    const el = this.matches[this.at] && this.parts(this.matches[this.at]!)[0]?.el
    if (!el) return
    this.follow.userScroll()
    el.scrollIntoView({ block: 'center', behavior: 'instant' })
  }
}

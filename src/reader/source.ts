// What a file type gives the reader: how to open its file, and the open document. See docs/ARCHITECTURE.md.
import type { FollowScroll } from '../highlight/follow-scroll'
import type { ReadingTargets } from '../highlight/sentence-pointer'
import type { Settings } from '../shared/settings'
import type { SentenceItem } from '../shared/types'
import type { ViewerNav } from './header/ReaderHeader'
import type { Notice } from './notice'

/** An open document, as the reader drives it. Pages (or sections) are numbered from 1. */
export interface ReaderView {
  /** The sentences to read; none when the document has no text. */
  items: SentenceItem[]
  /** The page of each sentence. */
  places: readonly { page: number }[]
  /** The header's page, zoom, search and side panel controls. */
  controls: ViewerNav
  targets: ReadingTargets
  /** Names this document for resume. */
  documentId: string
  /** Where sentence `index` begins on the page; undefined until that is rendered. */
  startOf(index: number): Element | undefined
  firstVisiblePage(top: number): number
  /** Marks sentence `index` as being read; scrolls to it only when `follow`. */
  highlight(index: number, settings: Settings, follow: boolean): void | Promise<void>
  /** Marks characters [from, to) of sentence `index`'s text. */
  drawWord(index: number, from: number, to: number): void
  clearWord(): void
  /** Nothing is being read. */
  clear(): void
  /** Shown when there are no sentences. */
  noText: string
  /** Something to tell the user about an open document (for example that only part of it is read). */
  notice?: Notice
}

export interface OpenContext {
  tabId: number | null
  follow: FollowScroll
  setTitle(title: string): void
  /** Asks the user for the file's password; `wrong` after one that did not open it. */
  askPassword(wrong: boolean): Promise<string>
}

export interface ReaderSource {
  /** The title until the document's own is known. */
  title: string
  /** Said while it opens. */
  loading: string
  /** The open document, or why it cannot be opened. */
  open(context: OpenContext): Promise<{ view: ReaderView } | { problem: Notice }>
}

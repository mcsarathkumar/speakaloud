// How every reader page starts: the shell, this tab, opening the document, resuming where listening was, and showing
// whatever goes wrong. A viewer only opens its file and gives back a ReaderView.
import { DEFAULT_SETTINGS, loadSettings, type Settings } from '../shared/settings'
import type { PlaybackState, SentenceItem } from '../shared/types'
import { FollowScroll } from '../highlight/follow-scroll'
import { createListeningPlace } from './listening-place'
import type { Notice } from './notice'
import { renderShell, type ReaderShellProps } from './reader-shell'
import type { ViewerNav } from './header/ReaderHeader'
import type { ReadingTargets } from '../highlight/sentence-pointer'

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
}

export interface ReaderSource {
  /** The title until the document's own is known. */
  title: string
  /** Said while it opens. */
  loading: string
  /** The open document, or why it cannot be opened. */
  open(context: OpenContext): Promise<{ view: ReaderView } | { problem: Notice }>
}

const errorState = (s: Pick<Settings, 'voice' | 'speed'>, message: string): PlaybackState =>
  ({ status: 'error', index: 0, total: 0, voice: s.voice, speed: s.speed, error: { kind: 'no-text', message } })

export async function bootReader(shell: HTMLElement, pages: HTMLElement, source: ReaderSource): Promise<void> {
  let view: ReaderView | null = null
  const follow = new FollowScroll()
  const place = createListeningPlace({
    spans: () => view?.places ?? [],
    startOf: (index) => view?.startOf(index),
    firstVisiblePage: (top) => view?.firstVisiblePage(top) ?? 1,
    follow,
  })
  const props: ReaderShellProps = {
    title: source.title,
    tabId: null,
    items: null,
    notice: { kind: 'loading', message: source.loading },
    localState: null,
    startIndexForPlay: () => (view ? place.startIndex() : 0),
    onSentence: (index, settings, follows) => {
      if (!view) return
      place.remember(index)
      void view.highlight(index, settings, follows)
    },
    onIdle: () => view?.clear(),
    drawWord: (index, from, to) => view?.drawWord(index, from, to),
    clearWord: () => view?.clearWord(),
    pages,
    follow,
  }
  const show = (patch: Partial<ReaderShellProps>): void => {
    Object.assign(props, patch)
    renderShell(shell, { ...props })
  }
  const setTitle = (title: string): void => {
    document.title = `${title} – openspeech_phonon`
    show({ title })
  }

  try {
    show({})
    const tabId = (await chrome.tabs.getCurrent().catch(() => undefined))?.id ?? null
    show({ tabId })
    const opened = await source.open({ tabId, follow, setTitle })
    if ('problem' in opened) return show({ notice: opened.problem })
    const doc = (view = opened.view)
    show({ view: doc.controls, targets: doc.targets })
    if (doc.items.length === 0) {
      // Said in this tab's own shell, without starting the reader. Nothing is broadcast: playback events belong to the
      // offscreen controller (the worker ignores any other sender), and a popup on this tab points to these controls.
      return show({ notice: { kind: 'no-text', message: doc.noText }, localState: errorState(await loadSettings(), doc.noText) })
    }
    // Before the items are shown, so that Auto-Play starts from the restored place too.
    const at = await place.open(doc.documentId)
    if (at !== null) {
      await doc.highlight(at, { ...(await loadSettings()), highlight: true }, false)
      place.reveal(at)
    }
    show({ items: doc.items, notice: doc.notice ?? null })
  } catch (error) {
    // Whatever goes wrong, the tab shows it rather than hanging on "Opening…".
    console.error(error)
    const why = error instanceof Error && error.message ? `: ${error.message}` : '.'
    const message = `Could not open this file${why}`
    show({ notice: null, localState: errorState(DEFAULT_SETTINGS, message) })
  }
}

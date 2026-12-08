import type { Pronunciation } from './pronunciations'
import type { ErrorInfo, PlaybackState, SentenceItem } from './types'

export type PlaybackCommand =
  | { type: 'cmd/read'; items: SentenceItem[]; sourceTabId: number; startIndex?: number }
  | { type: 'cmd/toggle' | 'cmd/pause' | 'cmd/resume' | 'cmd/stop' | 'cmd/next' | 'cmd/prev'
      | 'cmd/next-paragraph' | 'cmd/prev-paragraph' | 'cmd/get-snapshot' }
  | { type: 'cmd/jump'; index: number }
  | { type: 'cmd/set-voice'; voice: string }
  | { type: 'cmd/set-speed'; speed: number }
  // worker → offscreen: offscreen has no chrome.storage. `muted` absent (an older sender) leaves mute unchanged.
  | { type: 'cmd/configure'; baseUrl: string; model: string; voice: string; speed: number; muted?: boolean; pronunciations?: Pronunciation[] }
  | { type: 'cmd/restore'; items: SentenceItem[]; index: number; sourceTabId: number | null } // worker → fresh offscreen after it was closed
/** What tab/read extracts: the page, the selection, or 'auto' (the selection, else the page when nothing is selected). */
export type ReadMode = 'page' | 'selection' | 'auto'
export type TabRequest =
  | { type: 'tab/read'; tabId: number; mode: ReadMode }
  | { type: 'tab/open-pdf'; tabId: number }
/** From a content script only (the worker uses sender.tab.id): the on-page layer's Play, speed and Settings. */
export type PageRequest = { type: 'page/read'; startIndex?: number } | { type: 'page/open-panel' }
/**
 * worker → the extension's PDF viewer tab (Alt+A, the context menu, tab/read on that tab): read the PDF as its own
 * "Read PDF" button does. A PDF has no DOM selection the worker could extract, so every mode reads the whole document
 * (v1 ignores a text-layer selection). The viewer answers synchronously with ViewerReadReply.
 */
export type ViewerRequest = { type: 'viewer/read'; mode: ReadMode }
export type ViewerReadReply = { started: boolean }
export type PlaybackEvent =
  | { type: 'evt/state'; state: PlaybackState; sourceTabId: number | null }
  | { type: 'evt/sentence'; index: number; sourceTabId: number | null }
  | { type: 'evt/doc'; items: SentenceItem[]; sourceTabId: number | null }
  // Where the audio of sentence `index` is, as of `at` (ms since the epoch): position/duration/speech* are seconds of
  // audio, duration is null until known. For estimating the current word (UI pages, and the source tab); never stored.
  | { type: 'evt/timing'; index: number; duration: number | null; position: number; rate: number; at: number
      playing: boolean; speechStart?: number; speechEnd?: number; sourceTabId: number | null }
/** worker → content script. 'content/extract' is answered with a ContentResult; show/hide (the on-page layer) are not. */
export type ContentRequest =
  | { type: 'content/extract'; mode: 'page' | 'selection' }
  | { type: 'content/show' } | { type: 'content/hide' }
export type ExtractMode = Extract<ContentRequest, { type: 'content/extract' }>['mode']
export type ContentResult = { items: SentenceItem[]; error?: ErrorInfo }
export interface Snapshot { state: PlaybackState; items: SentenceItem[]; sourceTabId: number | null }
/**
 * Name of the port the offscreen document keeps open to the worker. Chrome closing the document disconnects it, which
 * tells the worker that a read reported as playing has stopped (see reportClosedRead in src/background/index.ts).
 */
export const OFFSCREEN_PORT = 'offscreen'

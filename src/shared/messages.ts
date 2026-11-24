import type { ErrorInfo, PlaybackState, SentenceItem } from './types'

export type PlaybackCommand =
  | { type: 'cmd/read'; items: SentenceItem[]; sourceTabId: number; startIndex?: number }
  | { type: 'cmd/toggle' | 'cmd/pause' | 'cmd/resume' | 'cmd/stop' | 'cmd/next' | 'cmd/prev'
      | 'cmd/next-paragraph' | 'cmd/prev-paragraph' | 'cmd/get-snapshot' }
  | { type: 'cmd/jump'; index: number }
  | { type: 'cmd/set-voice'; voice: string }
  | { type: 'cmd/set-speed'; speed: number }
  | { type: 'cmd/configure'; baseUrl: string; voice: string; speed: number } // worker → offscreen: offscreen has no chrome.storage
  | { type: 'cmd/restore'; items: SentenceItem[]; index: number; sourceTabId: number | null } // worker → fresh offscreen after it was closed
/** What tab/read extracts: the page, the selection, or 'auto' (the selection, else the page when nothing is selected). */
export type ReadMode = 'page' | 'selection' | 'auto'
export type TabRequest =
  | { type: 'tab/read'; tabId: number; mode: ReadMode }
  | { type: 'tab/open-pdf'; tabId: number }
export type PlaybackEvent =
  | { type: 'evt/state'; state: PlaybackState; sourceTabId: number | null }
  | { type: 'evt/sentence'; index: number; sourceTabId: number | null }
  | { type: 'evt/doc'; items: SentenceItem[]; sourceTabId: number | null }
export type ContentRequest = { type: 'content/extract'; mode: 'page' | 'selection' }
export type ContentResult = { items: SentenceItem[]; error?: ErrorInfo }
export interface Snapshot { state: PlaybackState; items: SentenceItem[]; sourceTabId: number | null }

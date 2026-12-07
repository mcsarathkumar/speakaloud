// Reading a tab, as asked by the toolbar, a shortcut, a menu, the side panel or the page itself.
import {
  type ContentResult, type PageRequest, type PlaybackEvent, type ReadMode, type TabRequest, type ViewerReadReply,
  type ViewerRequest,
} from '../shared/messages'
import { READER_PAGES } from '../formats/registry'
import { viewerUrl } from '../library/pdf-action'
import { loadSettings } from '../shared/settings'
import { broadcast, deliver } from './playback'
import { readSnapshot, SOURCE_URL_KEY } from './stored-read'
import { clearTab, errorState, extractFromTab, relayToTab, tabUrl } from './tabs'

/** 'auto' extracts the selection and falls back to the page when there is none (no-text). */
async function extract(tabId: number, mode: ReadMode): Promise<ContentResult> {
  if (mode !== 'auto') return extractFromTab(tabId, mode)
  const sel = await extractFromTab(tabId, 'selection')
  return sel.items.length === 0 && (!sel.error || sel.error.kind === 'no-text') ? extractFromTab(tabId, 'page') : sel
}

/** The extension's own PDF viewer (query and fragment ignored). Its own pages' URLs are always visible to it. */
function isViewer(url: string | undefined): boolean {
  return !!url && READER_PAGES.some((path) => url.split(/[?#]/)[0] === chrome.runtime.getURL(path))
}

/**
 * The viewer tab cannot be injected (an extension page) and has no DOM selection to extract: it is asked to read its
 * PDF itself, as its "Read PDF" button does (it sends cmd/read with its own tab as the source). When it has nothing to
 * read yet it says so on its own page; when it does not answer at all, the worker reports that once.
 */
async function readViewer(tabId: number, mode: ReadMode): Promise<void> {
  try {
    const r = (await chrome.tabs.sendMessage(tabId, { type: 'viewer/read', mode } satisfies ViewerRequest)) as
      | ViewerReadReply
      | undefined
    if (r && typeof r.started === 'boolean') return
  } catch {
    /* viewer closed, or not listening yet */
  }
  const error = { kind: 'no-text' as const, message: 'The reader is not ready yet. Try again in a moment.' }
  await broadcast({ type: 'evt/state', state: errorState(await loadSettings(), error), sourceTabId: tabId })
}

export async function readTab(tabId: number, mode: ReadMode, from?: { startIndex?: number }): Promise<void> {
  if (isViewer(await tabUrl(tabId))) return readViewer(tabId, mode)
  const [result, s] = await Promise.all([extract(tabId, mode), loadSettings()])
  if (result.error || result.items.length === 0) {
    const error = result.error ?? { kind: 'no-text' as const, message: 'Nothing to read on this page.' }
    const failed: PlaybackEvent = { type: 'evt/state', state: errorState(s, error), sourceTabId: tabId }
    await broadcast(failed)
    // Asked from the page (`from`): its rail shows why. Not when this tab's own read is loaded: it keeps its highlight.
    if (from && (await readSnapshot())?.sourceTabId !== tabId) relayToTab(failed)
    return
  }
  // The read below replaces whatever was playing; the tab that was being read must drop its highlight.
  const prev = (await readSnapshot())?.sourceTabId
  if (prev != null && prev !== tabId) await clearTab(prev, s)
  const url = await tabUrl(tabId)
  if (url) await chrome.storage.session.set({ [SOURCE_URL_KEY]: { tabId, url } })
  const startIndex = from?.startIndex
  const at = startIndex !== undefined && Number.isInteger(startIndex) && startIndex >= 0 ? { startIndex } : {}
  await deliver({ type: 'cmd/read', items: result.items, sourceTabId: tabId, ...at })
}

/**
 * Opens the tab's PDF in the extension's viewer, in the same tab. The side panel has already obtained the host permission
 * for the PDF's origin (permissions.request needs the user's click, which the worker does not have).
 */
async function openPdf(tabId: number): Promise<void> {
  const url = await tabUrl(tabId)
  if (!url || !/^(https?|file):/i.test(url)) return
  await chrome.tabs.update(tabId, { url: viewerUrl(chrome.runtime.getURL(''), url) })
}

const READ_MODES: readonly ReadMode[] = ['page', 'selection', 'auto']

export function onTabRequest(req: TabRequest): void {
  if (!Number.isInteger(req.tabId)) return
  if (req.type === 'tab/read') {
    if (READ_MODES.includes(req.mode)) void readTab(req.tabId, req.mode).catch(() => {})
  }
  else if (req.type === 'tab/open-pdf') void openPdf(req.tabId).catch(() => {})
}

/** Tabs whose page/read is still being served: a double click on the rail's Play starts one read. */
const pageReads = new Set<number>()

function pageRead(tabId: number, startIndex: number | undefined): void {
  if (pageReads.has(tabId)) return
  pageReads.add(tabId)
  void readTab(tabId, 'page', { startIndex }).catch(() => {}).finally(() => pageReads.delete(tabId))
}

/** The on-page layer's requests, about the tab that sent them; ignored from anything that is not in a tab. */
export function onPageRequest(req: PageRequest, sender: chrome.runtime.MessageSender | undefined): void {
  const tabId = sender?.tab?.id
  if (tabId === undefined || tabId < 0) return
  if (req.type === 'page/read') pageRead(tabId, req.startIndex)
  else if (req.type === 'page/open-panel') openPanel(tabId)
}

/** sidePanel.open needs the user's gesture: call this before anything asynchronous. */
export function openPanel(tabId: number): void {
  try {
    void chrome.sidePanel.open({ tabId }).catch(() => {})
  } catch {
    /* no side panel API */
  }
}

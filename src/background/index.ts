// Service worker: wires Chrome's events to the offscreen document's lifecycle (document.ts), the read itself
// (playback.ts) and reading a tab (reading.ts).
import { OFFSCREEN_PORT, type PageRequest, type PlaybackCommand, type PlaybackEvent, type TabRequest } from '../shared/messages'
import { pdfActionFor } from '../library/pdf-action'
import { watchAllSites } from './all-sites'
import { ensureOffscreen, fromOffscreen, hasOffscreen, watchSettings } from './document'
import { deliver, onCommand, onEvent, playbackState, reportClosedRead, sourceTabId } from './playback'
import { onPageRequest, onTabRequest, openPanel, readTab } from './reading'
import { createMenus, createShortcuts } from './shortcuts'
import { readSnapshot, SOURCE_URL_KEY } from './stored-read'
import { sameDocument, showOnTab } from './tabs'

export { ensureOffscreen, fromOffscreen, hasOffscreen, OFFSCREEN_PATH, send } from './document'

chrome.runtime.onMessage.addListener((msg: { type?: unknown }, sender, sendResponse) => {
  const type = typeof msg?.type === 'string' ? msg.type : ''
  if (type.startsWith('cmd/')) {
    void onCommand(msg as PlaybackCommand, sendResponse).catch(() => {})
    return type === 'cmd/get-snapshot' ? true : undefined
  }
  if (type.startsWith('tab/')) onTabRequest(msg as TabRequest)
  else if (type.startsWith('page/')) onPageRequest(msg as PageRequest, sender)
  else if (type.startsWith('evt/') && fromOffscreen(sender)) onEvent(msg as PlaybackEvent)
  return undefined
})

// The document keeps a port open to the worker (src/offscreen/main.ts); it disconnects when Chrome closes the document.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== OFFSCREEN_PORT || !fromOffscreen(port.sender)) return
  port.onDisconnect.addListener(() => void reportClosedRead())
})

// Closing the tab being read ends the reading.
chrome.tabs.onRemoved.addListener((tabId) => {
  void (async () => {
    if ((await sourceTabId()) === tabId) await deliver({ type: 'cmd/stop' })
  })().catch(() => {})
})

// Navigating the tab being read ends the reading too: its text and highlight ranges are gone. A reload counts as
// well, and so does any load whose URL the extension cannot see (activeTab is revoked by the navigation itself).
// A #fragment change on the same document does not.
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status !== 'loading') return
  void (async () => {
    if ((await sourceTabId()) !== tabId) return
    const src = (await chrome.storage.session.get(SOURCE_URL_KEY))[SOURCE_URL_KEY] as
      | { tabId: number; url: string }
      | undefined
    if (changeInfo.url && src?.tabId === tabId && changeInfo.url !== src.url && sameDocument(changeInfo.url, src.url)) {
      return
    }
    await deliver({ type: 'cmd/stop' })
  })().catch(() => {})
})

watchSettings()

const shortcuts = createShortcuts({ state: playbackState, readTab, deliver })

/**
 * The toolbar button (it also grants activeTab for the tab): open the side panel, then show the on-page layer.
 * sidePanel.open needs the user's gesture, so it is called first, before anything asynchronous. Deliberately not
 * setPanelBehavior({ openPanelOnActionClick }): that would swallow this event and with it the activeTab grant.
 */
function onActionClicked(tab?: Pick<chrome.tabs.Tab, 'id' | 'url'>): void {
  const tabId = tab?.id
  if (tabId === undefined || tabId < 0) return
  openPanel(tabId)
  // Nothing is put on a PDF, in our viewer or Chrome's: the side panel offers what can be done with it.
  const pdf = pdfActionFor(tab?.url, chrome.runtime.getURL('').replace(/\/$/, ''))
  if (pdf !== 'viewer' && pdf !== 'read-pdf') void showOnTab(tabId)
}
chrome.action.onClicked.addListener(onActionClicked)

chrome.commands.onCommand.addListener((command) => {
  void shortcuts.onCommand(command).catch(() => {})
})
chrome.contextMenus.onClicked.addListener((info, tab) => {
  void shortcuts.onContextMenuClicked(info, tab).catch(() => {})
})
// Chrome persists the menus across restarts, so they are (re)created on install/update/reload only.
chrome.runtime.onInstalled.addListener(() => {
  void createMenus().catch(() => {})
})
watchAllSites()

// Read-only hook for the e2e harness (tests/e2e): the worker global is unreachable from web pages. Playwright cannot
// press extension shortcuts, click the toolbar button or click context-menu items, so the tests call the same handlers through it.
;(globalThis as { __openspeech?: unknown }).__openspeech = {
  ensureOffscreen,
  hasOffscreen,
  readSnapshot,
  onCommand: shortcuts.onCommand,
  onContextMenuClicked: shortcuts.onContextMenuClicked,
  onActionClicked,
}

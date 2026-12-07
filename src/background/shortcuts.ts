// Keyboard commands (manifest `commands`) and context menus. The decisions live here; index.ts supplies the playback
// plumbing (status, read, deliver) so this file stays free of listeners and can be unit tested through the worker.
import type { PlaybackCommand, ReadMode } from '../shared/messages'
import type { PlaybackState } from '../shared/types'
import { openReader } from '../library/open-reader'

export const MENU_READ_SELECTION = 'read-selection'
export const MENU_READ_PAGE = 'read-page'
export const MENU_OPEN_READER = 'open-reader'

const MENU_MODES: Record<string, ReadMode> = { [MENU_READ_SELECTION]: 'selection', [MENU_READ_PAGE]: 'page' }

export interface ShortcutDeps {
  /** Current playback state: the live document's if one is open, else what the stored snapshot implies. */
  state(): Promise<Pick<PlaybackState, 'status' | 'total'>>
  /** The same flow as the side panel's tab/read. */
  readTab(tabId: number, mode: ReadMode): Promise<void>
  /** Delivers a command to the offscreen document (creating it, and restoring the snapshot, when needed). */
  deliver(cmd: PlaybackCommand): Promise<void>
}

type Status = Pick<PlaybackState, 'status' | 'total'>
/** An error mid-read (total > 0) keeps the read loaded: toggle retries it and next/prev skip past it. */
const retryable = (s: Status) => s.status === 'error' && s.total > 0
const active = (s: Status) => s.status === 'loading' || s.status === 'playing' || s.status === 'paused' || retryable(s)
const validTab = (id: unknown): id is number => Number.isInteger(id) && (id as number) >= 0

/** The active tab of the last focused window (the command also grants activeTab for it), or null. */
async function activeTabId(): Promise<number | null> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
    return validTab(tab?.id) ? tab.id : null
  } catch {
    return null
  }
}

export function createShortcuts(deps: ShortcutDeps) {
  /**
   * Set while a toggle-play is being handled, the tab read included (extraction can take a while on a big page):
   * a second press in that window is ignored, or a double Alt+A would start two reads. Held from the start, since
   * two presses could otherwise both see "idle" before either read begins.
   */
  let pendingRead = false

  /**
   * toggle-play: pause while loading/playing, resume while paused (or retry after an error mid-read), otherwise
   * read the active tab (its selection, else the whole page). next-sentence / prev-sentence only act on a loaded
   * read: while idle the worker would bring up an offscreen document for nothing.
   */
  async function onCommand(command: string): Promise<void> {
    if (command !== 'toggle-play' && command !== 'next-sentence' && command !== 'prev-sentence') return
    if (command === 'toggle-play') {
      if (pendingRead) return
      pendingRead = true
      try {
        const status = await deps.state()
        if (status.status === 'paused' || retryable(status)) return await deps.deliver({ type: 'cmd/resume' })
        if (active(status)) return await deps.deliver({ type: 'cmd/pause' })
        const tabId = await activeTabId()
        if (tabId !== null) await deps.readTab(tabId, 'auto')
      } finally {
        pendingRead = false
      }
      return
    }
    const status = await deps.state()
    if (active(status)) await deps.deliver({ type: command === 'next-sentence' ? 'cmd/next' : 'cmd/prev' })
  }

  /** A menu click grants activeTab for that tab, so injection works on any site. */
  async function onContextMenuClicked(
    info: Pick<chrome.contextMenus.OnClickData, 'menuItemId'>,
    tab?: Pick<chrome.tabs.Tab, 'id'>,
  ): Promise<void> {
    if (info?.menuItemId === MENU_OPEN_READER) return openReader()
    const mode = MENU_MODES[String(info?.menuItemId)]
    if (!mode || !validTab(tab?.id)) return
    await deps.readTab(tab.id, mode)
  }

  return { onCommand, onContextMenuClicked }
}

/**
 * (Re)creates the menus. Chrome keeps an extension's context menus across browser restarts, so this runs on
 * runtime.onInstalled only (install, update, reload); removeAll first so an update or reload does not hit
 * duplicate ids.
 */
export async function createMenus(): Promise<void> {
  await chrome.contextMenus.removeAll()
  chrome.contextMenus.create({ id: MENU_READ_SELECTION, title: 'Read selection aloud', contexts: ['selection'] })
  chrome.contextMenus.create({ id: MENU_READ_PAGE, title: 'Read this page aloud', contexts: ['page'] })
  // On the toolbar icon's own right-click menu: one step to the reader from any tab.
  chrome.contextMenus.create({ id: MENU_OPEN_READER, title: 'Open reader', contexts: ['action'] })
}

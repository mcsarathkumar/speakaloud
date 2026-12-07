// Service worker: offscreen lifecycle, config push, snapshot persistence and tab routing
// (content script injection, tab/read, event relay to the source tab, source tab lifecycle).
import {
  OFFSCREEN_PORT, type ContentResult, type PageRequest, type PlaybackCommand, type PlaybackEvent, type ReadMode,
  type Snapshot, type TabRequest, type ViewerReadReply, type ViewerRequest,
} from '../shared/messages'
import { loadSettings, onSettingsChanged, type Settings } from '../shared/settings'
import type { PlaybackState } from '../shared/types'
import { READER_PAGES } from '../formats/registry'
import { pdfActionFor, viewerUrl } from '../sidepanel/pdf-action'
import { watchAllSites } from './all-sites'
import { showStateOnBadge } from './badge'
import { createMenus, createShortcuts } from './shortcuts'
import {
  clearRead, endStoredRead, pauseStoredRead, readSnapshot, snapshotFromStorage, SOURCE_URL_KEY, writeSnapshot,
  type StoredSnapshot,
} from './stored-read'
import { clearTab, errorState, extractFromTab, relayToTab, sameDocument, showOnTab, tabUrl } from './tabs'

export const OFFSCREEN_PATH = 'src/offscreen/offscreen.html'

// Commands that must never bring up a document that is not there.
const NO_CREATE = new Set<PlaybackCommand['type']>([
  'cmd/stop', 'cmd/pause', 'cmd/get-snapshot', 'cmd/configure', 'cmd/restore',
])

/** chrome.runtime.sendMessage that never rejects ("Receiving end does not exist" when nobody listens). */
export async function send(msg: PlaybackCommand): Promise<void> {
  try {
    await chrome.runtime.sendMessage(msg)
  } catch {
    /* no receiver */
  }
}

export async function hasOffscreen(): Promise<boolean> {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT' as chrome.runtime.ContextType],
  })
  return contexts.length > 0
}

type ConfigureCommand = Extract<PlaybackCommand, { type: 'cmd/configure' }>

/** The settings the offscreen document uses, as its cmd/configure. */
function configureCommand(s: Settings): ConfigureCommand {
  return { type: 'cmd/configure', baseUrl: s.baseUrl, voice: s.voice, speed: s.speed, muted: s.muted }
}

/**
 * The last ATTEMPTED cmd/configure (JSON; set before the send, whether or not it arrived), so a change to settings the
 * offscreen document does not use sends nothing. Correctness relies on two things: every new offscreen document is
 * configured in `ensureOffscreen` (a fresh document never depends on this cache), and nothing sends cmd/set-speed,
 * cmd/set-voice or other cmd/set-* commands (the UI changes those settings through saved settings only), so the
 * document's settings never drift from what this remembers.
 */
let lastConfigure: string | null = null

function sendConfigure(s: Settings): Promise<void> {
  const cmd = configureCommand(s)
  lastConfigure = JSON.stringify(cmd)
  return send(cmd)
}

async function configure(): Promise<void> {
  await sendConfigure(await loadSettings())
}

let creating: Promise<boolean> | null = null
/**
 * True while a new document is being restored and configured. A fresh document's controller is idle with the
 * default voice and speed until then, so an `evt/state idle` it emits in that window (e.g. from configure's
 * setVoice/setSpeed) says nothing about the read and must not delete the snapshot being restored.
 * The window lasts only for the restore + configure round trips (milliseconds).
 */
let restoring = false

/** Make sure the offscreen document exists. Resolves true if this call (or a concurrent one) created it. */
export function ensureOffscreen(): Promise<boolean> {
  creating ??= (async () => {
    if (await hasOffscreen()) return false
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: ['AUDIO_PLAYBACK' as chrome.offscreen.Reason],
      justification: 'Plays speech synthesized by the local Ollama phonon model.',
    })
    // Read the snapshot before anything reaches the new document, and restore before configuring: once restored
    // the controller is paused with its items, so configure's voice/speed changes emit a paused state, not idle.
    const snap = await readSnapshot()
    restoring = !!snap
    try {
      if (snap) await send({ type: 'cmd/restore', items: snap.items, index: snap.index, sourceTabId: snap.sourceTabId })
      await configure()
    } finally {
      restoring = false
    }
    return true
  })().finally(() => {
    creating = null
  })
  return creating
}

// Snapshot writes are serialised so evt/doc → evt/state ordering is preserved.
let writes: Promise<void> = Promise.resolve()
function serial(fn: () => Promise<void>): Promise<void> {
  writes = writes.then(fn).catch(() => {})
  return writes
}
function persist(fn: () => Promise<void>): void {
  void serial(fn)
}

function onEvent(evt: PlaybackEvent): void {
  relayToTab(evt)
  if (evt.type === 'evt/timing') return // the word clock only: no snapshot or badge
  if (evt.type === 'evt/doc') {
    const snap: StoredSnapshot = { items: evt.items, index: 0, sourceTabId: evt.sourceTabId }
    persist(async () => {
      // A read started by another source (e.g. the PDF viewer sends cmd/read itself) replaces the previous one:
      // the tab that was being read drops its highlight.
      const prev = (await readSnapshot())?.sourceTabId
      await writeSnapshot(snap)
      if (prev != null && prev !== evt.sourceTabId) await clearTab(prev, await loadSettings())
    })
  } else if (evt.type === 'evt/state') {
    const { status, index } = evt.state
    showStateOnBadge(evt.state)
    if (status === 'idle' && restoring) return // the fresh document's pre-restore state, not the end of the read
    persist(async () => {
      if (status === 'idle') return clearRead()
      const snap = await readSnapshot()
      if (!snap) return
      await writeSnapshot({ ...snap, index, status, sourceTabId: evt.sourceTabId })
    })
  }
}

const CLOSING_RECHECK_MS = 250

/** Broadcast a state that did not come from the document to every UI page and the source tab (as onEvent relays). */
async function report(state: PlaybackState, sourceTabId: number | null): Promise<void> {
  const evt: PlaybackEvent = { type: 'evt/state', state, sourceTabId }
  relayToTab(evt)
  await broadcast(evt)
}

/**
 * Chrome closes the AUDIO_PLAYBACK document ~30 s after its audio stops being audible, also mid-read: while muted, or
 * always in headless Chrome. With no document (checked inside the write chain, after any pending evt/state), a read
 * the UIs last heard as loading/playing is reported paused at the stored sentence; Resume restores it there.
 * Chrome may still list the closing document when its port disconnects, so a listed one is checked once more shortly
 * after. A document that appears while the stored read is being paused (a resume) makes that paused stale: not sent.
 */
function reportClosedRead(recheck = true): Promise<void> {
  return serial(async () => {
    if (creating) return
    if (await hasOffscreen()) {
      if (recheck) setTimeout(() => void reportClosedRead(false), CLOSING_RECHECK_MS)
      return
    }
    const r = await pauseStoredRead()
    if (!r || (await hasOffscreen()) || creating) return
    await report(r.state, r.sourceTabId)
  })
}

/** Stop with no document: drop the stored read and tell the UIs and the source tab it is over (idle). */
function stopClosedRead(): Promise<void> {
  return serial(async () => {
    const r = await endStoredRead()
    if (r) await report(r.state, r.sourceTabId)
  })
}

/**
 * The document answers the original broadcast itself, but one that is still starting up may have missed
 * it, which would leave the caller hanging on our open channel. So relay the request and forward the
 * document's own reply (whichever reply arrives first wins; both are the document's state).
 */
async function relaySnapshot(): Promise<Snapshot> {
  if (creating) await creating.catch(() => false)
  try {
    const r = (await chrome.runtime.sendMessage({ type: 'cmd/get-snapshot' } satisfies PlaybackCommand)) as
      | Snapshot
      | undefined
    if (r && typeof r === 'object' && 'state' in r) return r
  } catch {
    /* document not listening (yet) */
  }
  return snapshotFromStorage()
}

async function onCommand(cmd: PlaybackCommand, reply: (r: Snapshot) => void): Promise<void> {
  if (NO_CREATE.has(cmd.type)) {
    // A document being created missed this broadcast (or is not listening yet): deliver stop/pause after
    // creation, or the command re-sent by the creation would start playback after the user stopped it.
    // Both are idempotent, so a duplicate delivery is harmless.
    if (creating && (cmd.type === 'cmd/stop' || cmd.type === 'cmd/pause')) {
      await creating.catch(() => false)
      await send(cmd)
      if (cmd.type === 'cmd/stop') persist(clearRead)
      return
    }
    const open = await hasOffscreen()
    if (cmd.type === 'cmd/get-snapshot') reply(open ? await relaySnapshot() : await snapshotFromStorage())
    else if (cmd.type === 'cmd/stop' && !open) await stopClosedRead()
    else if (cmd.type === 'cmd/pause' && !open) await reportClosedRead()
    return // otherwise the document received the broadcast and handles it
  }
  // The broadcast reached the document only if it already existed; otherwise deliver it now.
  if (await ensureOffscreen()) await send(cmd)
}

/**
 * A command the worker itself issues. The worker never receives its own runtime.sendMessage, so it takes the
 * route a broadcast would: an existing document gets it directly; otherwise onCommand creates the document
 * (or, for stop/pause, waits for one being created) and delivers it once.
 * Known limitation (no dedupe protocol): a command *broadcast by a UI page* while the document is being
 * created can reach the new document directly and again via onCommand's re-send. That is harmless for the
 * idempotent commands; UI pages therefore never send navigation commands while idle (see src/reader/PlayerPill.tsx).
 */
async function deliver(cmd: PlaybackCommand): Promise<void> {
  if (!creating && (await hasOffscreen())) await send(cmd)
  await onCommand(cmd, () => {})
}

/** Broadcast a state that did not come from the document (UI pages listen for evt/state; errors go on the badge). */
async function broadcast(evt: PlaybackEvent): Promise<void> {
  if (evt.type === 'evt/state') showStateOnBadge(evt.state)
  try {
    await chrome.runtime.sendMessage(evt)
  } catch {
    /* no UI open */
  }
}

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

async function readTab(tabId: number, mode: ReadMode, from?: { startIndex?: number }): Promise<void> {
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

function onTabRequest(req: TabRequest): void {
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
function onPageRequest(req: PageRequest, sender: chrome.runtime.MessageSender | undefined): void {
  const tabId = sender?.tab?.id
  if (tabId === undefined || tabId < 0) return
  if (req.type === 'page/read') pageRead(tabId, req.startIndex)
  else if (req.type === 'page/open-panel') openPanel(tabId)
}

/** sidePanel.open needs the user's gesture: call this before anything asynchronous. */
function openPanel(tabId: number): void {
  try {
    void chrome.sidePanel.open({ tabId }).catch(() => {})
  } catch {
    /* no side panel API */
  }
}

/** The worker may have been suspended since the read started, so the source tab comes from storage. */
async function sourceTabId(): Promise<number | null> {
  return (await readSnapshot())?.sourceTabId ?? null
}

/**
 * Playback events are the offscreen controller's alone: an evt/* from any other context (a UI page, a content script)
 * would otherwise rewrite the snapshot and redirect the relay away from the tab actually being read. The sender URL
 * (fragment and query ignored) must be the offscreen document's.
 */
export function fromOffscreen(sender: chrome.runtime.MessageSender | undefined): boolean {
  const url = typeof sender?.url === 'string' ? sender.url.split(/[?#]/)[0] : ''
  return url !== '' && url === chrome.runtime.getURL(OFFSCREEN_PATH)
}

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

onSettingsChanged((s) => {
  // theme, autoSpeed, highlight and followScroll are not the document's: re-sending an unchanged configure would only
  // make its controller re-emit its state. A new document is always configured on creation (ensureOffscreen).
  if (JSON.stringify(configureCommand(s)) === lastConfigure) return
  void sendConfigure(s)
})

/** State of the read: the open document's own, else what the stored snapshot implies (paused, or idle). */
async function playbackState(): Promise<PlaybackState> {
  return (creating || (await hasOffscreen()) ? await relaySnapshot() : await snapshotFromStorage()).state
}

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

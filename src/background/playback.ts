// The read itself, between the UI pages, the offscreen document and storage: commands in, events out, the snapshot
// kept, and what to report when Chrome has closed the document.
import { type PlaybackCommand, type PlaybackEvent, type Snapshot } from '../shared/messages'
import { loadSettings } from '../shared/settings'
import type { PlaybackState } from '../shared/types'
import { showStateOnBadge } from './badge'
import { ensureOffscreen, hasOffscreen, isRestoring, pendingDocument, send } from './document'
import {
  clearRead, endStoredRead, pauseStoredRead, readSnapshot, snapshotFromStorage, writeSnapshot, type StoredSnapshot,
} from './stored-read'
import { clearTab, relayToTab } from './tabs'

// Commands that must never bring up a document that is not there.
const NO_CREATE = new Set<PlaybackCommand['type']>([
  'cmd/stop', 'cmd/pause', 'cmd/get-snapshot', 'cmd/configure', 'cmd/restore',
])

// Snapshot writes are serialised so evt/doc → evt/state ordering is preserved.
let writes: Promise<void> = Promise.resolve()
function serial(fn: () => Promise<void>): Promise<void> {
  writes = writes.then(fn).catch(() => {})
  return writes
}
function persist(fn: () => Promise<void>): void {
  void serial(fn)
}

export function onEvent(evt: PlaybackEvent): void {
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
    if (status === 'idle' && isRestoring()) return // the fresh document's pre-restore state, not the end of the read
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
export function reportClosedRead(recheck = true): Promise<void> {
  return serial(async () => {
    if (pendingDocument()) return
    if (await hasOffscreen()) {
      if (recheck) setTimeout(() => void reportClosedRead(false), CLOSING_RECHECK_MS)
      return
    }
    const r = await pauseStoredRead()
    if (!r || (await hasOffscreen()) || pendingDocument()) return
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
  await pendingDocument()?.catch(() => false)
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

export async function onCommand(cmd: PlaybackCommand, reply: (r: Snapshot) => void): Promise<void> {
  if (NO_CREATE.has(cmd.type)) {
    // A document being created missed this broadcast (or is not listening yet): deliver stop/pause after
    // creation, or the command re-sent by the creation would start playback after the user stopped it.
    // Both are idempotent, so a duplicate delivery is harmless.
    const creating = pendingDocument()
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
 * idempotent commands; UI pages therefore never send navigation commands while idle (see src/reader/player/PlayerPill.tsx).
 */
export async function deliver(cmd: PlaybackCommand): Promise<void> {
  if (!pendingDocument() && (await hasOffscreen())) await send(cmd)
  await onCommand(cmd, () => {})
}

/** Broadcast a state that did not come from the document (UI pages listen for evt/state; errors go on the badge). */
export async function broadcast(evt: PlaybackEvent): Promise<void> {
  if (evt.type === 'evt/state') showStateOnBadge(evt.state)
  try {
    await chrome.runtime.sendMessage(evt)
  } catch {
    /* no UI open */
  }
}

/** The worker may have been suspended since the read started, so the source tab comes from storage. */
export async function sourceTabId(): Promise<number | null> {
  return (await readSnapshot())?.sourceTabId ?? null
}

/** State of the read: the open document's own, else what the stored snapshot implies (paused, or idle). */
export async function playbackState(): Promise<PlaybackState> {
  return (pendingDocument() || (await hasOffscreen()) ? await relaySnapshot() : await snapshotFromStorage()).state
}

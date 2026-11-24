// Service worker: offscreen lifecycle, config push and snapshot persistence.
// Task 9 adds tab routing, content scripts, context menu and commands.
import type { PlaybackCommand, PlaybackEvent, Snapshot } from '../shared/messages'
import { loadSettings, onSettingsChanged } from '../shared/settings'
import type { SentenceItem } from '../shared/types'

export const OFFSCREEN_PATH = 'src/offscreen/offscreen.html'
const SNAPSHOT_KEY = 'snapshot'

/** What survives the offscreen document being closed (Chrome closes it ~30 s after audio stops). */
export interface StoredSnapshot { items: SentenceItem[]; index: number; sourceTabId: number | null }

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

async function configure(): Promise<void> {
  const s = await loadSettings()
  await send({ type: 'cmd/configure', baseUrl: s.baseUrl, voice: s.voice, speed: s.speed })
}

export async function readSnapshot(): Promise<StoredSnapshot | undefined> {
  const got = await chrome.storage.session.get(SNAPSHOT_KEY)
  return got[SNAPSHOT_KEY] as StoredSnapshot | undefined
}

let creating: Promise<boolean> | null = null

/** Make sure the offscreen document exists. Resolves true if this call (or a concurrent one) created it. */
export function ensureOffscreen(): Promise<boolean> {
  creating ??= (async () => {
    if (await hasOffscreen()) return false
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: ['AUDIO_PLAYBACK' as chrome.offscreen.Reason],
      justification: 'Plays speech synthesized by the local Ollama phonon model.',
    })
    await configure()
    const snap = await readSnapshot()
    if (snap) await send({ type: 'cmd/restore', items: snap.items, index: snap.index, sourceTabId: snap.sourceTabId })
    return true
  })().finally(() => {
    creating = null
  })
  return creating
}

// Snapshot writes are serialised so evt/doc → evt/state ordering is preserved.
let writes: Promise<void> = Promise.resolve()
function persist(fn: () => Promise<void>): void {
  writes = writes.then(fn).catch(() => {})
}

function onEvent(evt: PlaybackEvent): void {
  if (evt.type === 'evt/doc') {
    const snap: StoredSnapshot = { items: evt.items, index: 0, sourceTabId: evt.sourceTabId }
    persist(() => chrome.storage.session.set({ [SNAPSHOT_KEY]: snap }))
  } else if (evt.type === 'evt/state') {
    const { status, index } = evt.state
    persist(async () => {
      if (status === 'idle') return chrome.storage.session.remove(SNAPSHOT_KEY)
      const snap = await readSnapshot()
      if (!snap) return
      await chrome.storage.session.set({ [SNAPSHOT_KEY]: { ...snap, index, sourceTabId: evt.sourceTabId } })
    })
  }
}

async function snapshotFromStorage(): Promise<Snapshot> {
  const [snap, s] = await Promise.all([readSnapshot(), loadSettings()])
  const items = snap?.items ?? []
  return {
    state: snap && items.length > 0
      ? { status: 'paused', index: snap.index, total: items.length, voice: s.voice, speed: s.speed }
      : { status: 'idle', index: 0, total: 0, voice: s.voice, speed: s.speed },
    items,
    sourceTabId: snap?.sourceTabId ?? null,
  }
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
      if (cmd.type === 'cmd/stop') persist(() => chrome.storage.session.remove(SNAPSHOT_KEY))
      return
    }
    const open = await hasOffscreen()
    if (cmd.type === 'cmd/get-snapshot') reply(open ? await relaySnapshot() : await snapshotFromStorage())
    else if (cmd.type === 'cmd/stop' && !open) persist(() => chrome.storage.session.remove(SNAPSHOT_KEY))
    return // otherwise the document received the broadcast and handles it
  }
  // The broadcast reached the document only if it already existed; otherwise deliver it now.
  if (await ensureOffscreen()) await send(cmd)
}

chrome.runtime.onMessage.addListener((msg: { type?: unknown }, _sender, sendResponse) => {
  const type = typeof msg?.type === 'string' ? msg.type : ''
  if (type.startsWith('cmd/')) {
    void onCommand(msg as PlaybackCommand, sendResponse).catch(() => {})
    return type === 'cmd/get-snapshot' ? true : undefined
  }
  if (type.startsWith('evt/')) onEvent(msg as PlaybackEvent)
  return undefined
})

onSettingsChanged((s) => {
  void send({ type: 'cmd/configure', baseUrl: s.baseUrl, voice: s.voice, speed: s.speed })
})

// Read-only hook for the e2e harness (tests/e2e): the worker global is unreachable from web pages.
;(globalThis as { __openspeech?: unknown }).__openspeech = { ensureOffscreen, hasOffscreen, readSnapshot }

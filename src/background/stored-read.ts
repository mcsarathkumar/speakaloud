// The read as stored in chrome.storage.session: what survives the offscreen document being closed (Chrome closes it
// ~30 s after its audio stops being audible: after a pause, while muted, or always in headless Chrome).
import type { Snapshot } from '../shared/messages'
import { loadSettings } from '../shared/settings'
import type { PlaybackStatus, SentenceItem } from '../shared/types'

export const SNAPSHOT_KEY = 'snapshot'
/** URL of the tab last read ({tabId, url}), to tell a same-document #hash change from a navigation. */
export const SOURCE_URL_KEY = 'sourceUrl'

/** `status` is the document's last reported one (absent before its first evt/state). */
export interface StoredSnapshot { items: SentenceItem[]; index: number; sourceTabId: number | null; status?: PlaybackStatus }

export async function readSnapshot(): Promise<StoredSnapshot | undefined> {
  const got = await chrome.storage.session.get(SNAPSHOT_KEY)
  return got[SNAPSHOT_KEY] as StoredSnapshot | undefined
}

export function writeSnapshot(snap: StoredSnapshot): Promise<void> {
  return chrome.storage.session.set({ [SNAPSHOT_KEY]: snap })
}

/** The read is over: drop its snapshot and the URL of the tab it came from (nothing of it stays stored). */
export function clearRead(): Promise<void> {
  return chrome.storage.session.remove([SNAPSHOT_KEY, SOURCE_URL_KEY])
}

/** The state with no document: paused at the stored sentence (a restore would load it there), or idle. */
export async function snapshotFromStorage(): Promise<Snapshot> {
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

/** A stored read last reported loading/playing becomes paused; its paused state, or null when there is none. */
export async function pauseStoredRead(): Promise<Snapshot | null> {
  const snap = await readSnapshot()
  if (!snap || (snap.status !== 'loading' && snap.status !== 'playing')) return null
  await writeSnapshot({ ...snap, status: 'paused' })
  return snapshotFromStorage()
}

/** Drop the stored read; the idle state for its source tab, or null when nothing was stored. */
export async function endStoredRead(): Promise<Snapshot | null> {
  const snap = await readSnapshot()
  await clearRead()
  return snap ? { ...(await snapshotFromStorage()), sourceTabId: snap.sourceTabId } : null
}

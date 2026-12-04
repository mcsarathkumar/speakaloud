// Auto-Skip rebuilds mid-read: when the viewer hands the shell new items (a skip category was switched), a read of
// this tab in progress continues in the new items at the same sentence (or the next kept one: mapIndex, set by the
// viewer with the items). Playing or loading: cmd/read at the mapped index. Paused, or an error with a document:
// cmd/read { paused: true } (the offscreen loads it paused there, emitting evt/doc and the paused state). Idle: the
// items only change here; nothing is sent. New items with nothing to read stop a read in progress.
import { useEffect, useRef } from 'preact/hooks'
import type { PlaybackCommand } from '../shared/messages'
import type { PlaybackState, SentenceItem } from '../shared/types'

export interface ReadRebuildOptions {
  items: SentenceItem[] | null
  tabId: number | null
  state: PlaybackState
  /** The sentence being read (evt/sentence), in the old items. */
  index: number
  /** Old sentence index -> its index in the new items (the identity, clamped, when absent). */
  mapIndex?(i: number): number
  send(c: PlaybackCommand): void
  /** A rebuilt read was sent: its evt/doc follows (until then, evt/sentence belongs to the old read). */
  onRebuilt?(): void
}

export function useReadRebuild(o: ReadRebuildOptions): void {
  const prev = useRef(o.items)
  const latest = useRef(o)
  latest.current = o
  useEffect(() => {
    const before = prev.current
    prev.current = o.items
    const { items, tabId, state, index, mapIndex, send } = latest.current
    if (!before || !items || before === items || tabId === null) return
    const playing = state.status === 'playing' || state.status === 'loading'
    const paused = state.status === 'paused' || (state.status === 'error' && state.total > 0)
    if (!playing && !paused) return
    if (items.length === 0) {
      send({ type: 'cmd/stop' })
      return
    }
    const mapped = mapIndex ? mapIndex(index) : index
    const startIndex = Math.max(0, Math.min(Number.isInteger(mapped) ? mapped : 0, items.length - 1))
    send({ type: 'cmd/read', items, sourceTabId: tabId, startIndex, ...(paused ? { paused: true } : {}) })
    latest.current.onRebuilt?.()
  }, [o.items])
}

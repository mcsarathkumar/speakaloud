// Auto-Skip rebuilds mid-read: when the viewer hands the shell new items (a skip category was switched), a read of
// this tab in progress continues in the new items at the same sentence (or the next kept one: mapIndex, set by the
// viewer with the items). Playing or loading: cmd/read at the mapped index. Paused, or an error with a document:
// cmd/read { paused: true } (the offscreen loads it paused there, emitting evt/doc and the paused state). Idle: the
// items only change here; nothing is sent. New items with nothing to read stop a read in progress.
// The position is state.index, where Play goes on from. The last evt/sentence can be one behind it (the next sentence
// was selected but paused before its audio started, or one ended just after Pause).
// Until the offscreen answers (an evt/doc with the items that were sent, then a state), state and evt/sentence are
// still about other items: a further rebuild then starts from the position asked for. Matching the items keeps an
// earlier rebuild's answer, or a recreated document's restore of the old items, from counting.
import { useEffect, useRef } from 'preact/hooks'
import type { PlaybackCommand } from '../shared/messages'
import type { PlaybackState, SentenceItem } from '../shared/types'

export interface ReadRebuildOptions {
  items: SentenceItem[] | null
  tabId: number | null
  state: PlaybackState
  /** Old sentence index -> its index in the new items (the identity, clamped, when absent). */
  mapIndex?(i: number): number
  send(c: PlaybackCommand): void
}

export interface ReadRebuild {
  /** A rebuilt read's evt/doc has not arrived: an evt/sentence now is about other items. */
  awaiting(): boolean
  /** This tab's evt/doc. */
  onDoc(items: SentenceItem[]): void
  /** This tab's evt/state. */
  onState(): void
  /** This tab's read ended. */
  reset(): void
}

interface Pending { items: SentenceItem[]; startIndex: number; docSeen: boolean }

const sameItems = (a: SentenceItem[], b: SentenceItem[]): boolean =>
  a.length === b.length && a.every((x, i) => x.text === b[i]!.text && x.paragraph === b[i]!.paragraph)

export function useReadRebuild(o: ReadRebuildOptions): ReadRebuild {
  const prev = useRef(o.items)
  const latest = useRef(o)
  latest.current = o
  const pending = useRef<Pending | null>(null)
  useEffect(() => {
    const before = prev.current
    prev.current = o.items
    const { items, tabId, state, mapIndex, send } = latest.current
    if (!before || !items || before === items || tabId === null) return
    const playing = state.status === 'playing' || state.status === 'loading'
    const paused = state.status === 'paused' || (state.status === 'error' && state.total > 0)
    if (!playing && !paused) return
    if (items.length === 0) {
      pending.current = null
      send({ type: 'cmd/stop' })
      return
    }
    const at = pending.current ? pending.current.startIndex : state.index
    const mapped = mapIndex ? mapIndex(at) : at
    const startIndex = Math.max(0, Math.min(Number.isInteger(mapped) ? mapped : 0, items.length - 1))
    pending.current = { items, startIndex, docSeen: false }
    send({ type: 'cmd/read', items, sourceTabId: tabId, startIndex, ...(paused ? { paused: true } : {}) })
  }, [o.items])
  return {
    awaiting: () => pending.current !== null && !pending.current.docSeen,
    onDoc: (items) => {
      if (pending.current && sameItems(pending.current.items, items)) pending.current.docSeen = true
    },
    onState: () => {
      if (pending.current?.docSeen) pending.current = null
    },
    reset: () => void (pending.current = null),
  }
}

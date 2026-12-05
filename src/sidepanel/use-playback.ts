// The panel's view of the current read: the snapshot on mount, then evt/*. Like every UI page it handles evt/* only
// (it also receives the cmd/* and tab/* broadcasts), never returns true from its listener and never sends evt/*.
import { useEffect, useState } from 'preact/hooks'
import type { PlaybackCommand, PlaybackEvent, Snapshot } from '../shared/messages'
import { DEFAULT_SETTINGS } from '../shared/settings'
import type { PlaybackState, SentenceItem } from '../shared/types'

const INITIAL: PlaybackState = { status: 'idle', index: 0, total: 0, voice: DEFAULT_SETTINGS.voice, speed: DEFAULT_SETTINGS.speed }

/** A read is loaded: active, or stopped by an error mid-read (Retry and navigation still apply). */
export const isLoaded = (s: PlaybackState): boolean =>
  s.status === 'loading' || s.status === 'playing' || s.status === 'paused' || (s.status === 'error' && s.total > 0)

export interface Playback {
  state: PlaybackState
  items: SentenceItem[]
  /** Index (into items) of the sentence being read, or null. */
  current: number | null
}

export function usePlayback(): Playback {
  const [state, setState] = useState<PlaybackState>(INITIAL)
  const [items, setItems] = useState<SentenceItem[]>([])
  const [current, setCurrent] = useState<number | null>(null)

  useEffect(() => {
    // Live events are newer than the snapshot reply, which may arrive after them.
    let liveState = false
    let liveDoc = false
    let liveSentence = false
    const listener = (msg: unknown) => {
      const evt = msg as PlaybackEvent | null
      if (evt?.type === 'evt/state' && evt.state) {
        liveState = true
        setState(evt.state)
        if (!isLoaded(evt.state)) setCurrent(null)
      } else if (evt?.type === 'evt/doc' && Array.isArray(evt.items)) {
        liveDoc = true
        setItems(evt.items)
        setCurrent(null)
      } else if (evt?.type === 'evt/sentence' && Number.isInteger(evt.index)) {
        liveSentence = true
        setCurrent(evt.index)
      }
      return undefined
    }
    chrome.runtime.onMessage.addListener(listener)
    ;(chrome.runtime.sendMessage({ type: 'cmd/get-snapshot' } satisfies PlaybackCommand) as Promise<Snapshot | undefined>)
      .then((snap) => {
        if (!snap?.state) return
        if (!liveState) setState(snap.state)
        if (!liveDoc && Array.isArray(snap.items)) setItems(snap.items)
        if (!liveDoc && !liveSentence && !liveState && isLoaded(snap.state)) setCurrent(snap.state.index)
      })
      .catch(() => {})
    return () => chrome.runtime.onMessage.removeListener(listener)
  }, [])

  return { state, items, current }
}

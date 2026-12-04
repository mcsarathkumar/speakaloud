// The viewer's one runtime listener. Like the popup it handles evt/* only (never cmd/* or tab/*, never returning
// true), and only events for its own tab (or state replies without a source). It also answers the worker's
// viewer/read (Alt+A, the context menu on this tab) synchronously, by doing what the pill's Play does.
import { useEffect, useRef, useState } from 'preact/hooks'
import type { PlaybackCommand, PlaybackEvent, Snapshot, ViewerReadReply } from '../shared/messages'
import { DEFAULT_SETTINGS } from '../shared/settings'
import type { PlaybackState, SentenceItem } from '../shared/types'
import type { Timing } from '../reader/word-timing'

export const INITIAL_STATE: PlaybackState = { status: 'idle', index: 0, total: 0, voice: DEFAULT_SETTINGS.voice, speed: DEFAULT_SETTINGS.speed }

const ACTIVE: ReadonlySet<PlaybackState['status']> = new Set(['loading', 'playing', 'paused'])

export interface ViewerEventHandlers {
  /** Start reading (viewer/read); false when there is nothing to read. */
  read(): boolean
  /** Playback moved to sentence `index` of this tab's read. */
  onSentence(index: number): void
  /** Reading of this tab ended (stopped, finished, failed, or another tab took over). */
  onIdle(): void
  /** A new read of this tab began (evt/doc). Not a `loading` state: the controller also emits those mid-read. */
  onNewRead?(items: SentenceItem[]): void
  /** An evt/state of this tab arrived. */
  onState?(state: PlaybackState): void
  /** False while an evt/sentence would belong to a read being replaced (an Auto-Skip rebuild awaiting its evt/doc). */
  acceptSentence?(): boolean
  /** An evt/timing of this tab's audio (the word highlight's clock). */
  onTiming?(t: Timing): void
}

/**
 * This tab's playback state and the sentence being read (`index` follows evt/sentence: state.index can move on
 * while paused after the end). A new read (evt/doc, then a `loading` state at its start index) moves `index` to
 * where that read starts at once, before its first evt/sentence; a new read loaded paused (evt/doc, then a `paused`
 * state) moves `index` there and reports it as the sentence. `localState` (the no-text error) replaces the state.
 * `ready`: the snapshot reply arrived (or failed), so `state` says whether this tab already has a read.
 * `otherRead`: the snapshot, or an evt/state since, showed another tab loading, playing or paused (it stays true).
 */
export function useViewerEvents(tabId: number | null, localState: PlaybackState | null, handlers: ViewerEventHandlers): { state: PlaybackState; index: number; ready: boolean; otherRead: boolean } {
  const [state, setState] = useState<PlaybackState>(INITIAL_STATE)
  const [index, setIndex] = useState(0)
  const [ready, setReady] = useState(false)
  const [otherRead, setOtherRead] = useState(false)
  const cb = useRef(handlers)
  cb.current = handlers
  const localRef = useRef(localState)
  localRef.current = localState

  useEffect(() => {
    if (localState) setState(localState)
  }, [localState])

  useEffect(() => {
    if (tabId === null) return
    let live = false // an evt/state arrived: it is newer than the snapshot reply
    let fresh = false // an evt/doc arrived and no state since: a paused state now is a read loaded paused (Auto-Skip)
    const sentence = (i: number) => {
      if (cb.current.acceptSentence?.() === false) return
      setIndex(i)
      cb.current.onSentence(i)
    }
    /** Another tab's read that a cmd/read from here would discard. */
    const noteOther = (source: number | null, s: PlaybackState) => {
      if (source !== null && source !== tabId && ACTIVE.has(s.status)) setOtherRead(true)
    }
    const listener = (msg: unknown, sender: chrome.runtime.MessageSender, sendResponse: (r: ViewerReadReply) => void) => {
      const evt = msg as PlaybackEvent | null
      const type: string = typeof evt?.type === 'string' ? evt.type : ''
      // Alt+A or the context menu on this tab, relayed by the worker (not a content script: those have a tab).
      if (type === 'viewer/read') {
        if (sender?.id === chrome.runtime.id && !sender.tab) sendResponse({ started: cb.current.read() })
        return undefined // answered synchronously: never keep the channel open
      }
      if (!type.startsWith('evt/') || !evt) return undefined
      if (evt.type === 'evt/state' && evt.state) noteOther(evt.sourceTabId, evt.state)
      if (evt.type === 'evt/state' && evt.state && evt.sourceTabId === tabId) {
        live = true
        const loadedPaused = fresh && evt.state.status === 'paused'
        fresh = false
        setState(evt.state)
        cb.current.onState?.(evt.state)
        if (evt.state.status === 'loading' && Number.isInteger(evt.state.index)) setIndex(evt.state.index)
        // A read loaded paused (cmd/read { paused }) has no evt/sentence: its sentence is the paused index.
        if (loadedPaused && Number.isInteger(evt.state.index)) sentence(evt.state.index)
        if (evt.state.status === 'idle' || evt.state.status === 'error') cb.current.onIdle()
      } else if (evt.type === 'evt/sentence' && evt.sourceTabId === tabId && Number.isInteger(evt.index)) {
        sentence(evt.index)
      } else if (evt.type === 'evt/doc' && evt.sourceTabId === tabId) {
        setIndex(0) // a new read of this tab (its loading or paused state follows with the start index)
        fresh = true
        cb.current.onNewRead?.(evt.items)
      } else if (evt.type === 'evt/timing' && evt.sourceTabId === tabId && Number.isInteger(evt.index)) {
        const { type: _type, sourceTabId: _source, ...t } = evt
        cb.current.onTiming?.(t)
      }
      return undefined
    }
    chrome.runtime.onMessage.addListener(listener)
    ;(chrome.runtime.sendMessage({ type: 'cmd/get-snapshot' } satisfies PlaybackCommand) as Promise<Snapshot | undefined>)
      .then((snap) => {
        if (snap?.state) noteOther(snap.sourceTabId, snap.state)
        if (live || localRef.current || !snap?.state) return
        if (snap.sourceTabId === tabId) {
          setState(snap.state)
          if (snap.state.status !== 'idle' && snap.state.status !== 'error') sentence(snap.state.index)
        } else if (snap.sourceTabId === null) {
          setState(snap.state)
        }
      })
      .catch(() => {})
      .finally(() => setReady(true))
    return () => chrome.runtime.onMessage.removeListener(listener)
  }, [tabId])

  return { state, index, ready, otherRead }
}

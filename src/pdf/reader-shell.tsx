// The PDF viewer's reader shell: a slim header (ReaderHeader.tsx: file title, settings menu), cards on the canvas
// (loading, load problems, the Ollama setup check, playback errors) and the floating player pill, wired to this tab.
// The popup's "Read page" injects a content script, which extension pages do not allow, so the viewer sends cmd/read
// itself with its own tab as the source. Voice, speed, mute and auto speed are only ever changed through the saved settings: the
// worker pushes them to the offscreen document (cmd/configure), so nothing here sends cmd/set-*. That includes the
// automatic speed-up (auto-speed.ts): each step is an update({ speed }) of the settings, made from evt/sentence only
// (never from a settings change, so the settings echo cannot step again). Follow-scroll pauses when the user scrolls
// the reading away (follow-scroll.ts) and "Scroll to listening" brings it back (use-scroll-to-listening.ts).
import { render, type JSX } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { PlaybackCommand } from '../shared/messages'
import { DEFAULT_SETTINGS, type Settings } from '../shared/settings'
import type { PlaybackState, SentenceItem } from '../shared/types'
import { HealthBanner } from '../ui/HealthBanner'
import { useHealth, useSettings } from '../ui/hooks'
import { currentPlatform } from '../ui/platform'
import { Icon } from '../ui-kit/icons'
import { applyTheme } from '../ui-kit/theme'
import { createAutoSpeed } from '../reader/auto-speed'
import { countWords, firstWord, stepSpeed, wordsRemaining } from '../reader/math'
import { PlayerPill } from '../reader/PlayerPill'
import { ScrollToListening } from '../reader/ScrollToListening'
import type { Timing } from '../reader/word-timing'
import { FollowScroll, RESUMES_FOLLOWING } from './follow-scroll'
import type { Notice } from './notice'
import { attachSentencePointer, type SentenceTargets } from './sentence-pointer'
import { NoticeCard, PlaybackErrorCard } from './ShellCards'
import type { PdfSentenceSpan } from './pdf-items'
import { ReaderHeader } from './ReaderHeader'
import type { ReaderKeyAction } from './reader-keys'
import { useReadRebuild } from './use-read-rebuild'
import { useReaderKeys } from './use-reader-keys'
import { useScrollToListening } from './use-scroll-to-listening'
import { useViewerEvents } from './use-viewer-events'
import { useWordHighlight } from './use-word-highlight'

const PLATFORM = currentPlatform()

export interface ReaderShellProps {
  /** The file name shown in the header. */
  title: string
  /** This viewer's tab (null until known). */
  tabId: number | null
  /** Sentences of the PDF; null while loading or when there is nothing to read. */
  items: SentenceItem[] | null
  /** Set by the viewer with rebuilt items (Auto-Skip): a sentence index in the previous items -> its index in these. */
  mapIndex?(oldIndex: number): number
  /** Loading progress or a load problem, shown as a card. */
  notice: Notice | null
  /** A state the viewer itself decided (the no-text error), shown as if the controller had sent it. */
  localState: PlaybackState | null
  /** Where Play (and Alt+A) starts: the first sentence of the first page in view. */
  startIndexForPlay(): number
  /** Highlight sentence `index` (playback moved there); scroll it into view only when `follow` is true. */
  onSentence(index: number, settings: Settings, follow: boolean): void
  /** Reading of this tab ended (stopped, finished, failed, or another tab took over). */
  onIdle(): void
  /** The pages container and its text-layer spans: hover tint and click-to-jump. */
  pages?: HTMLElement | null
  targets?: SentenceTargets | null
  /** Sentence `index`'s span, and the estimated word box over it (use-word-highlight.ts). */
  spanAt?(index: number): PdfSentenceSpan | undefined
  drawWord?(index: number, span: PdfSentenceSpan, from: number, to: number): void
  clearWord?(): void
  /** Follow-scroll state shared with the viewer's own scrolling (created here when not given). */
  follow?: FollowScroll
  /** Tests only: see CLICK_DELAY_MS. */
  clickDelayMs?: number
}

function send(msg: PlaybackCommand): void {
  chrome.runtime.sendMessage(msg).catch(() => {})
}

const isLoaded = (s: PlaybackState): boolean =>
  s.status === 'loading' || s.status === 'playing' || s.status === 'paused' || (s.status === 'error' && s.total > 0)

export function ReaderShell(p: ReaderShellProps): JSX.Element {
  const [settings, update] = useSettings()
  const s = settings ?? DEFAULT_SETTINGS
  const [health, retry] = useHealth(settings?.baseUrl)
  const settingsRef = useRef<Settings>(s)
  settingsRef.current = s
  const [closed, setClosed] = useState(false)
  const [skipOpen, setSkipOpen] = useState(false)
  // "Everything here is skipped" (skip-reading.ts): its card opens the Auto-Skip dialog.
  const notice = useMemo(
    () => (p.notice?.kind === 'all-skipped' ? { ...p.notice, action: { label: 'Auto-Skip settings', run: () => setSkipOpen(true) } } : p.notice),
    [p.notice],
  )
  const hostRef = useRef<HTMLDivElement>(null)
  /** Where focus goes after the pill collapses or comes back (only after a user action or while focus was there). */
  const moveFocus = useRef(false)
  const ownFollow = useMemo(() => new FollowScroll(), [])
  const follow = p.follow ?? ownFollow
  const auto = useRef(createAutoSpeed())
  useEffect(() => auto.current.reset(), [s.autoSpeed]) // switched off or on: count again from here

  /** Auto-Play is decided once per document; a read started by hand before that decides it too. */
  const autoPlayDone = useRef(false)
  /** Starts reading this PDF at `startIndex`; false when there is nothing to read yet. */
  const readFrom = (startIndex: number): boolean => {
    if (!p.items || p.items.length === 0 || p.tabId === null) return false
    autoPlayDone.current = true
    send({ type: 'cmd/read', items: p.items, sourceTabId: p.tabId, startIndex })
    return true
  }
  const startHere = (): boolean => {
    if (!p.items || p.items.length === 0) return false
    follow.resume()
    return readFrom(p.startIndexForPlay())
  }
  /** Auto speed: one settings update per 650-word boundary crossed in this read (never cmd/set-speed). */
  const autoStep = (i: number, st: Settings): void => {
    const item = p.items?.[i]
    if (!st.autoSpeed || !item) return
    const next = auto.current.onSentence(i, countWords(item.text), st.speed)
    if (next !== null) update({ speed: next })
  }

  // The word highlight's clock: the latest evt/timing of this tab's read, with the items it is about. Dropped when the
  // read ends, a new one starts or a sentence loads; ignored while an Auto-Skip rebuild is unanswered (old items).
  const [timing, setTiming] = useState<{ t: Timing; items: SentenceItem[] | null } | null>(null)
  const { state, index, ready, otherRead } = useViewerEvents(p.tabId, p.localState, {
    read: startHere,
    onSentence: (i) => {
      const st = settingsRef.current
      autoStep(i, st)
      p.onSentence(i, st, follow.next())
    },
    onIdle: () => {
      setTiming(null)
      rebuild.reset()
      p.onIdle()
    },
    onNewRead: (items) => {
      setTiming(null)
      rebuild.onDoc(items)
      auto.current.reset()
    },
    onState: (st) => {
      if (st.status === 'loading') setTiming(null)
      rebuild.onState()
    },
    onTiming: (t) => void (rebuild.awaiting() || setTiming({ t, items: p.items })), // the handlers are new each render
    // Late evt/sentence of a read an Auto-Skip rebuild is replacing are ignored (use-read-rebuild.ts).
    acceptSentence: () => !rebuild.awaiting(),
  })
  const stateRef = useRef(state)
  stateRef.current = state
  const rebuild = useReadRebuild({ items: p.items, tabId: p.tabId, state, mapIndex: p.mapIndex, send })
  // Auto-Play: decided at the first moment the items, the tab, the settings and the snapshot reply are all there, and
  // never again (not for rebuilt items, nor when it is switched on later). A read this tab already has is left as it
  // is, and so is another tab's (a cmd/read would discard its position). Everything skipped at open decides "no":
  // items a switch brings back are a rebuild.
  const loaded = settings !== null
  const allSkipped = p.notice?.kind === 'all-skipped'
  useEffect(() => {
    if (autoPlayDone.current) return
    if (allSkipped) autoPlayDone.current = true
    else if (loaded && ready && p.tabId !== null && p.items && p.items.length > 0) {
      autoPlayDone.current = true
      if (s.autoPlay && state.status === 'idle' && !otherRead) startHere()
    }
  }, [loaded, ready, p.tabId, p.items, allSkipped])
  /** The speed the next Alt+S / Alt+D steps from: set by the handler itself, so two presses before a render add up. */
  const speedRef = useRef(s.speed)
  speedRef.current = s.speed

  useReaderKeys((a: ReaderKeyAction): boolean => {
    const st = stateRef.current
    if (a === 'toggle') {
      if (st.status === 'playing' || st.status === 'loading') send({ type: 'cmd/pause' })
      else if (st.status === 'paused' || (st.status === 'error' && st.total > 0)) {
        follow.resume()
        send({ type: 'cmd/resume' })
      } else return startHere() // false (nothing to read): Space keeps scrolling the page
    } else if (a === 'slower' || a === 'faster') {
      speedRef.current = stepSpeed(speedRef.current, a === 'faster' ? 1 : -1)
      update({ speed: speedRef.current }) // saved settings only: the worker pushes it to the audio
    } else if (isLoaded(st)) {
      follow.resume()
      send({ type: a === 'next' ? 'cmd/next' : 'cmd/prev' })
    }
    return true
  })

  const theme = s.theme
  useEffect(() => applyTheme(document.documentElement, theme), [theme]) // the cleanup runs before the next apply

  const cursorColor = s.cursorColor
  useEffect(() => void (document.documentElement.dataset.cursor = cursorColor), [cursorColor]) // tokens.css: the band's colour

  const active = state.status === 'loading' || state.status === 'playing'
  useEffect(() => {
    if (!active) return // a read started (Play elsewhere, Alt+A): show the player again
    if (closed && hostRef.current?.contains(document.activeElement)) moveFocus.current = true // "Listen (show player)" had focus
    setClosed(false)
  }, [active])
  const collapse = (v: boolean): void => {
    moveFocus.current = true
    setClosed(v)
  }
  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    const sel = closed ? '.rd-listen' : '.rd-pill__main button'
    hostRef.current?.querySelector<HTMLElement>(sel)?.focus()
  }, [closed])

  const clickRef = useRef((i: number) => {})
  clickRef.current = (i: number) => {
    follow.resume()
    if (isLoaded(stateRef.current)) send({ type: 'cmd/jump', index: i })
    else readFrom(i)
  }
  const { pages, targets, clickDelayMs } = p
  const clickToListen = settings?.clickToListen // undefined until loaded: nothing is attached yet
  useEffect(() => {
    pages?.classList.toggle('rd-no-click', clickToListen === false) // viewer.css: no pointer cursor over the text
    if (!pages || !targets || !clickToListen) return
    return attachSentencePointer(pages, targets, { onSentenceClick: (i) => clickRef.current(i), clickDelayMs })
  }, [pages, targets, clickDelayMs, clickToListen])

  const reading = state.status === 'loading' || state.status === 'playing' || state.status === 'paused'
  const listening = useScrollToListening({ follow, targets, pages, index, reading, autoFollow: s.followScroll && s.highlight })
  // The highlight switched while reading: draw the current sentence again (or clear it), without scrolling to it.
  const highlight = settings?.highlight
  const shownHighlight = useRef(highlight)
  useEffect(() => {
    const before = shownHighlight.current
    shownHighlight.current = highlight
    if (before === undefined || before === highlight || !reading || rebuild.awaiting()) return
    p.onSentence(index, settingsRef.current, false)
  }, [highlight])
  const span = p.spanAt?.(index)
  useWordHighlight({
    enabled: !!highlight && !!span?.source,
    index,
    status: state.status,
    timing: timing && timing.items === p.items ? timing.t : null,
    text: p.items?.[index]?.text,
    span,
    draw: (i, from, to) => span && p.drawWord?.(i, span, from, to),
    clear: () => p.clearWord?.(),
  })
  const wordsLeft = useMemo(() => wordsRemaining(p.items ?? [], index), [p.items, index])
  const voices = health?.ok ? health.voices : [s.voice]
  const error = state.status === 'error' ? state.error : undefined
  // The no-text error is already the no-text notice; any other error (or a no-text start-up failure) gets a card.
  const showError = error && !(error.kind === 'no-text' && p.notice?.kind === 'no-text')
  const position = state.total > 0 && state.status !== 'idle' ? `${state.index + 1} / ${state.total}` : undefined

  return (
    <div class="rd-shell" data-status={state.status} data-error-kind={error?.kind} data-position={position}>
      <ReaderHeader title={p.title} settings={s} update={update} skipOpen={skipOpen} onSkipOpen={setSkipOpen} />
      <div class="rd-cards">
        {notice && <NoticeCard notice={notice} />}
        {health && !health.ok && (
          <div class="rd-card rd-card--health">
            <HealthBanner health={health} platform={PLATFORM} onRetry={retry} />
          </div>
        )}
        {showError && <PlaybackErrorCard error={error} />}
      </div>
      <div class="rd-pill-host" ref={hostRef}>
        <ScrollToListening visible={listening.visible && !closed} direction={listening.direction} onClick={listening.scrollToListening}
          word={firstWord(p.items?.[index]?.text ?? '')} />
        {closed ? (
          <button type="button" class="rd-listen" aria-label="Listen (show player)" onClick={() => collapse(false)}>
            <Icon name="play" size={18} />
            <span aria-hidden="true">Listen</span>
          </button>
        ) : (
          <PlayerPill
            state={{ ...state, speed: s.speed }}
            muted={s.muted}
            autoSpeed={s.autoSpeed}
            wordsLeft={wordsLeft}
            voices={voices}
            voice={s.voice}
            hasDocument={!!p.items && p.items.length > 0}
            onCommand={(c) => {
              if (RESUMES_FOLLOWING.has(c.type)) follow.resume()
              send(c)
            }}
            onPlayFromStart={() => void startHere()}
            onMuted={(muted) => update({ muted })}
            onSpeed={(speed) => update({ speed })}
            onAutoSpeed={(autoSpeed) => update({ autoSpeed })}
            onVoice={(voice) => update({ voice })}
            onClose={() => collapse(true)}
          />
        )}
      </div>
    </div>
  )
}

/** Renders (or re-renders with new props) the shell into `el`. */
export function renderShell(el: HTMLElement, props: ReaderShellProps): void {
  render(<ReaderShell {...props} />, el)
}

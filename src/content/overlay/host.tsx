// The on-page layer of a web page read: sentence band, word box, follow-scroll and the control rail, all inside the
// shadow root of one <openspeech-overlay> appended to <html>. It knows its tab's read from the events the worker
// relays; it changes no setting and no element of the page.
import { render } from 'preact'
import { FollowScroll } from '../../pdf/follow-scroll'
import { firstWord } from '../../reader/math'
import { ScrollToListening } from '../../reader/ScrollToListening'
import type { Timing } from '../../reader/word-timing'
import type { PageRequest, PlaybackCommand, PlaybackEvent } from '../../shared/messages'
import { DEFAULT_SETTINGS, loadSettings, onSettingsChanged, type Settings } from '../../shared/settings'
import type { PlaybackStatus } from '../../shared/types'
import type { ReaderDoc } from '../../text/extract'
import { applyTheme } from '../../ui-kit/theme'
import { createBands, liveRanges, rectsOf } from './bands'
import css from './overlay.css?inline'
import { Notice, Rail } from './rail'
import { createWordClock, subRanges } from './word'

const HOST = 'openspeech-overlay'

export interface Overlay {
  show(): void
  hide(): void
  setRead(doc: ReaderDoc): void
  onEvent(evt: PlaybackEvent): void
  destroy(): void
}

export function createOverlay(deps: { win: Window; send(msg: PlaybackCommand | PageRequest): void }): Overlay {
  const { win, send } = deps
  const doc = win.document
  // A content script from before an extension reload leaves its (dead) host behind.
  for (const stale of doc.querySelectorAll(`html > ${HOST}`)) stale.remove()
  const host = doc.createElement(HOST)
  const shadow = host.attachShadow({ mode: 'open' })
  const style = doc.createElement('style')
  style.textContent = css
  const root = doc.createElement('div')
  root.className = 'os-root'
  const controls = doc.createElement('div')
  const bands = createBands(root)
  root.append(controls)
  shadow.append(style, root)

  const follow = new FollowScroll(win)
  let read: ReaderDoc | null = null
  let status: PlaybackStatus = 'idle'
  let total = 0
  let current: number | null = null // the sentence being read (evt/sentence)
  let timing: Timing | null = null
  let word: { from: number; to: number } | null = null
  let notice: string | null = null // why the last read failed
  let settings: Settings | null = null // nothing is drawn or scrolled until it is known
  let shown = false
  let frame: number | null = null
  let detach: (() => void) | null = null
  let untheme = (): void => {}

  const ranges = (): Range[] => (current === null ? [] : (read?.ranges[current] ?? []))
  const text = (): string | undefined => (current === null ? undefined : read?.items[current]?.text)
  const loaded = (): boolean => status === 'loading' || status === 'playing' || status === 'paused' || (status === 'error' && total > 0)
  const highlighting = (): boolean => shown && !!settings?.highlight
  /** The PDF viewer's rule: following needs both settings. */
  const following = (): boolean => !!settings?.followScroll && settings.highlight

  const drawWord = (): void => {
    bands.draw('word', word && highlighting() ? subRanges(ranges(), text() ?? '', word.from, word.to) : [])
  }
  const clock = createWordClock({
    now: () => Date.now(),
    // The loop ends once the host has left the page (a stale script, or the page dropped it).
    raf: (cb) => win.requestAnimationFrame(() => { if (host.isConnected) cb() }),
    cancelRaf: (id) => win.cancelAnimationFrame(id),
    draw: (w) => { word = w; drawWord() },
  })
  const updateWord = (): void => clock.update({ enabled: highlighting(), index: current, status, timing, text: text() })

  /** Where the sentence being read is on screen; null without one that has a layout. */
  const extent = (): { top: number; bottom: number } | null => {
    const rects = rectsOf(ranges())
    return rects.length ? { top: Math.min(...rects.map((r) => r.top)), bottom: Math.max(...rects.map((r) => r.bottom)) } : null
  }
  const measureInView = (): void => {
    const e = extent()
    follow.setInView(!e || (e.bottom > 0 && e.top < win.innerHeight))
  }

  /** Centres the sentence being read: by its element, or by the window when that is too tall to say where it is. */
  const scrollToSentence = (): void => {
    const el = liveRanges(ranges())[0]?.startContainer.parentElement
    const e = extent()
    if (!el || !e) return
    const vh = win.innerHeight
    if (el.getBoundingClientRect().height <= vh * 0.6) follow.scrollIntoView(el)
    else follow.scrollIntoView({ scrollIntoView: (o) => win.scrollBy({ top: (e.top + e.bottom) / 2 - vh / 2, behavior: (o as ScrollIntoViewOptions).behavior }) })
  }

  /** A new sentence: keep it in the comfortable middle of the window, unless the user scrolled away. */
  const followSentence = (): void => {
    if (!shown || !following() || !follow.next()) return
    const e = extent()
    if (e && (e.top < win.innerHeight * 0.2 || e.bottom > win.innerHeight * 0.8)) scrollToSentence()
  }

  function toggle(): void {
    if (status === 'loading' || status === 'playing') return send({ type: 'cmd/pause' })
    follow.resume()
    dismiss()
    send(loaded() ? { type: 'cmd/resume' } : { type: 'page/read' })
  }
  function dismiss(): void {
    notice = null
    renderControls()
  }
  function move(type: 'cmd/prev' | 'cmd/next'): void {
    follow.resume()
    send({ type })
  }
  function close(): void {
    if (loaded()) send({ type: 'cmd/stop' })
    hide()
  }

  function renderControls(): void {
    const sentence = text()
    const e = follow.paused && following() && loaded() ? extent() : null
    render(
      <>
        <Rail
          status={status} loaded={loaded()} speed={(settings ?? DEFAULT_SETTINGS).speed}
          onToggle={toggle} onPrev={() => move('cmd/prev')} onNext={() => move('cmd/next')}
          onOpenPanel={() => send({ type: 'page/open-panel' })} onClose={close}
        />
        {notice && <Notice message={notice} onDismiss={dismiss} />}
        <ScrollToListening
          visible={!!e} direction={e && e.top < 0 ? 'up' : 'down'} word={sentence ? firstWord(sentence) : undefined}
          onClick={() => { follow.resume(); scrollToSentence() }}
        />
      </>,
      controls,
    )
  }

  function redraw(): void {
    bands.draw('reading', highlighting() ? ranges() : [])
    updateWord()
    renderControls()
  }

  const remeasure = (): void => {
    if (current === null || frame !== null) return // nothing drawn, nothing to measure
    frame = win.requestAnimationFrame(() => {
      frame = null
      if (!host.isConnected) return
      bands.draw('reading', highlighting() ? ranges() : [])
      drawWord()
      measureInView()
      renderControls()
    })
  }
  const scrollOptions = { capture: true, passive: true }

  function show(): void {
    if (!host.isConnected) doc.documentElement.append(host)
    if (shown) return
    shown = true
    detach = follow.attach()
    win.addEventListener('scroll', remeasure, scrollOptions)
    win.addEventListener('resize', remeasure)
    redraw()
  }

  function hide(): void {
    shown = false
    detach?.()
    detach = null
    win.removeEventListener('scroll', remeasure, scrollOptions)
    win.removeEventListener('resize', remeasure)
    if (frame !== null) win.cancelAnimationFrame(frame)
    frame = null
    follow.resume()
    redraw() // clears the bands and stops the word's frame loop
    host.remove()
  }

  const unsubscribe = follow.subscribe(() => { if (current !== null) renderControls() })

  // A page kept in the back/forward cache comes back as it was left, but its read is over (the worker stops it on
  // navigation) and another tab may be reading by then: forget it all, or the rail would control that read.
  function forget(): void {
    status = 'idle'
    total = 0
    current = null
    timing = null
    notice = null
    hide()
  }
  win.addEventListener('pagehide', forget)

  function apply(s: Settings): void {
    const first = settings === null
    settings = s
    untheme()
    untheme = applyTheme(root, s.theme, win)
    root.dataset.cursor = s.cursorColor
    redraw()
    if (first) followSentence()
  }
  let unwatch = (): void => {}
  try {
    let changed = false
    unwatch = onSettingsChanged((s) => { changed = true; apply(s) })
    loadSettings().then((s) => { if (!changed) apply(s) }).catch(() => apply(DEFAULT_SETTINGS))
  } catch {
    apply(DEFAULT_SETTINGS)
  }

  return {
    show,
    hide,
    setRead(next) {
      read = next
      notice = null
      current = null
      timing = null
      follow.resume()
      redraw()
    },
    onEvent(evt) {
      if (shown && !host.isConnected) doc.documentElement.append(host) // the page replaced its content
      if (evt.type === 'evt/timing') {
        const { type: _type, sourceTabId: _source, ...t } = evt
        timing = t
        updateWord()
      } else if (evt.type === 'evt/sentence') {
        current = evt.index
        followSentence()
        measureInView()
        redraw()
      } else if (evt.type === 'evt/state' && evt.state) {
        if (evt.state.status === 'error') {
          notice = evt.state.error?.message ?? null
          // No sentences: a read that never started. Whatever is loaded here (and its bands) stays.
          if (!evt.state.total) return renderControls()
        } else if (evt.state.status !== 'idle' || status === 'error') {
          notice = null // a new read, or the failed one was stopped
        }
        status = evt.state.status
        total = evt.state.total
        if (status === 'loading') timing = null
        if (status === 'idle' || status === 'error') {
          current = null
          timing = null
          follow.resume()
          follow.setInView(true)
        }
        redraw()
      } else if (evt.type === 'evt/doc') {
        timing = null
        notice = null
        updateWord()
        renderControls()
      }
    },
    destroy() {
      win.removeEventListener('pagehide', forget)
      hide()
      unsubscribe()
      unwatch()
      untheme()
      render(null, controls)
    },
  }
}

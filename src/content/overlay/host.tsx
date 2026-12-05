// The on-page layer of a web page: sentence band, word box, follow-scroll, the control rail, hover tint,
// click-to-jump and paragraph play, all inside the shadow root of one <openspeech-overlay> appended to <html>, and the
// listening bar under the title. It knows its tab's read from the events the worker relays; it changes no setting and
// no element of the page.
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
import { createBands } from './bands'
import { byUser } from './by-user'
import { createSentenceFollow } from './follow-sentence'
import css from './overlay.css?inline'
import { createPageControls } from './page-controls'
import type { BuildPreview } from './preview'
import { Notice, RailDock } from './rail'
import { watchSite } from './site'
import { createWordClock, subRanges } from './word'

const HOST = 'openspeech-overlay'

export interface Overlay {
  show(): void
  hide(): void
  setRead(doc: ReaderDoc): void
  /** How to extract the page without reading it: for the listening bar and paragraph play while no read is loaded. */
  setPreview(build: BuildPreview): void
  onEvent(evt: PlaybackEvent): void
  destroy(): void
}

/** `onClose`: the user closed the layer with the rail's Close. */
export function createOverlay(deps: { win: Window; send(msg: PlaybackCommand | PageRequest): void; onClose?(): void }): Overlay {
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

  const site = watchSite(win.location.origin, () => redraw())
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

  const view = createSentenceFollow(win, follow, ranges)
  const followSentence = (): void => {
    if (shown && following()) view.keep()
  }

  const page = createPageControls({
    win, bands, send,
    state: () => ({ shown, loaded: loaded(), status, read, settings, site: site.get() }),
    onMove: () => {
      follow.resume()
      dismiss()
    },
    onToggle: () => toggle(),
    onChange: () => renderControls(),
    onRedraw: () => redraw(),
  })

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
    deps.onClose?.()
  }

  function renderControls(): void {
    const sentence = text()
    const e = follow.paused && following() && loaded() ? view.extent() : null
    render(
      <>
        {site.get()?.sidePlayer && (
          <RailDock
            collapsed={page.crowded()}
            status={status} loaded={loaded()} speed={(settings ?? DEFAULT_SETTINGS).speed}
            onToggle={toggle} onPrev={() => move('cmd/prev')} onNext={() => move('cmd/next')}
            onOpenPanel={() => send({ type: 'page/open-panel' })} onClose={close}
          />
        )}
        {page.paragraphButton()}
        {notice && <Notice message={notice} onDismiss={dismiss} />}
        <ScrollToListening
          visible={!!e} direction={e && e.top < 0 ? 'up' : 'down'} word={sentence ? firstWord(sentence) : undefined}
          onClick={byUser(() => { follow.resume(); view.scrollTo() })}
        />
      </>,
      controls,
    )
  }

  function redraw(): void {
    page.updateBar() // first: inserting it moves the text the bands are measured from
    page.drawHover()
    bands.draw('reading', highlighting() ? ranges() : [])
    updateWord()
    renderControls()
  }

  const remeasure = (): void => {
    // Nothing drawn, nothing to measure.
    if ((current === null && !page.active()) || frame !== null) return
    frame = win.requestAnimationFrame(() => {
      frame = null
      if (!host.isConnected) return
      bands.draw('reading', highlighting() ? ranges() : [])
      drawWord()
      page.drawHover()
      view.measureInView()
      renderControls()
    })
  }
  const scrollOptions = { capture: true, passive: true }
  /** A new width (the side panel opening) also decides whether the rail still has room, with or without a read. */
  const onResize = (): void => {
    remeasure()
    if (current === null && !page.active()) renderControls()
  }

  function show(): void {
    if (!host.isConnected) doc.documentElement.append(host)
    if (shown) return
    shown = true
    detach = follow.attach()
    page.attach()
    win.addEventListener('scroll', remeasure, scrollOptions)
    win.addEventListener('resize', onResize)
    redraw()
  }

  function hide(): void {
    shown = false
    detach?.()
    detach = null
    page.detach()
    win.removeEventListener('scroll', remeasure, scrollOptions)
    win.removeEventListener('resize', onResize)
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
  const onPageHide = byUser(forget)
  win.addEventListener('pagehide', onPageHide)

  function apply(s: Settings): void {
    const first = settings === null
    settings = s
    untheme()
    untheme = applyTheme(root, s.theme, win)
    page.theme(s.theme)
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
  site.start()

  return {
    show,
    hide,
    setRead(next) {
      page.reset()
      read = next
      notice = null
      current = null
      timing = null
      follow.resume()
      redraw()
    },
    setPreview(build) {
      page.setPreview(build)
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
        view.measureInView()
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
      win.removeEventListener('pagehide', onPageHide)
      hide()
      unsubscribe()
      unwatch()
      site.destroy()
      untheme()
      render(null, controls)
      page.destroy()
    },
  }
}

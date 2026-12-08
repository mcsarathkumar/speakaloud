// The on-page layer of a web page: sentence band, word box, follow-scroll, the control rail, hover tint,
// click-to-jump, paragraph play and the reader view, all inside the shadow root of one <speakaloud-overlay> appended to
// <html>, and the listening bar under the title. It knows its tab's read from the events the worker relays; it changes no setting and
// no element of the page.
import { render } from 'preact'
import { FollowScroll } from '../highlight/follow-scroll'
import { firstWord, wordLabel } from '../shared/reading-math'
import { ScrollToListening } from '../highlight/ScrollToListening'
import type { PageRequest, PlaybackCommand, PlaybackEvent } from '../shared/messages'
import { DEFAULT_SETTINGS, type Settings } from '../shared/settings'
import type { ReaderDoc } from '../text/extract'
import { applyTheme } from '../ui/kit/theme'
import { createBands } from './reading/bands'
import { byUser } from './by-user'
import { createSentenceFollow } from './reading/follow-sentence'
import { createHighlight } from './reading/highlight'
import { createLayerDom } from './layer-dom'
import { createPageControls } from './controls/page-controls'
import type { BuildPreview } from './controls/preview'
import { Notice, RailDock } from './controls/rail'
import { applyEvent, forgetRead, isLoaded, newReadState, startRead } from './reading/read-state'
import { createReaderControl } from './reader-view/reader-control'
import { ReaderView } from './reader-view/reader-view'
import { watchSite } from './site'
import { watchSettings } from './watch-settings'

/** Narrower than this, the rail would cover the reader view's text (overlay.css gives it room from here up). */
const READER_NARROW = 600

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
  const { host, shadow, root } = createLayerDom(doc)
  const controls = doc.createElement('div')
  const bands = createBands(root)
  root.append(controls)

  const follow = new FollowScroll(win)
  const state = newReadState()
  let settings: Settings | null = null // nothing is drawn or scrolled until it is known
  let shown = false
  let frame: number | null = null
  let detach: (() => void) | null = null
  let untheme = (): void => {}

  const site = watchSite(win.location.origin, () => redraw())
  const loaded = (): boolean => isLoaded(state)
  const highlighting = (): boolean => shown && !!settings?.highlight
  /** The PDF viewer's rule: following needs both settings. */
  const following = (): boolean => !!settings?.followScroll && settings.highlight
  const marks = createHighlight({
    win, host, bands, state,
    enabled: highlighting,
    onPage: () => highlighting() && !reader.isOpen(),
    onWord: () => { if (reader.isOpen() || follow.paused) renderControls() }, // the view, or "scroll to listening"
  })
  const { ranges, text, updateWord } = marks

  const view = createSentenceFollow(win, follow, ranges)
  const followSentence = (): void => {
    if (shown && following() && !reader.isOpen()) view.keep()
  }

  const page = createPageControls({
    win, bands, send,
    state: () => ({
      shown, loaded: loaded(), status: state.status, read: state.read, settings, site: site.get(), reading: reader.isOpen(),
    }),
    onMove: () => {
      resumeFollow()
      dismiss()
    },
    onToggle: () => toggle(),
    onChange: () => renderControls(),
    onRedraw: () => redraw(),
  })

  const reader = createReaderControl({
    win, host, shadow, following,
    clickable: () => !!settings?.clickToListen,
    onPick: page.playSentence,
    onChange: () => {
      if (reader.isOpen()) page.detach()
      else if (shown) {
        page.attach()
        follow.resume() // the wheel was the view's, not a scroll of the page
      }
      redraw()
    },
    onFollowState: () => renderControls(),
  })

  function resumeFollow(): void {
    follow.resume()
    reader.resume()
  }
  function toggle(): void {
    if (state.status === 'loading' || state.status === 'playing') return send({ type: 'cmd/pause' })
    resumeFollow()
    dismiss()
    send(loaded() ? { type: 'cmd/resume' } : { type: 'page/read' })
  }
  function dismiss(): void {
    state.notice = null
    renderControls()
  }
  function move(type: 'cmd/prev' | 'cmd/next'): void {
    resumeFollow()
    send({ type })
  }
  function close(): void {
    if (loaded()) send({ type: 'cmd/stop' })
    hide()
    deps.onClose?.()
  }

  /** What "scroll to listening" shows: the word being read; until it is known, the sentence's first word. */
  function listeningWord(): string | undefined {
    const sentence = text()
    const word = marks.word()
    return sentence ? (word ? wordLabel(sentence.slice(word.from, word.to)) : firstWord(sentence)) : undefined
  }

  function readerView() {
    const direction = loaded() ? reader.away() : null
    return (
      <ReaderView
        doc={page.source()} lang={doc.documentElement.lang}
        current={highlighting() ? state.current : null} word={marks.word()}
        clickable={!!settings?.clickToListen}
        away={direction && { direction, word: listeningWord() }}
        onPick={reader.pick} onFollow={reader.scrollToCurrent} onClose={() => reader.close()}
      />
    )
  }

  /** The rail's message: unlike dismiss(), the user's own click, so the view gets back the focus the button had. */
  function dismissByUser(): void {
    dismiss()
    reader.focus()
  }

  function renderControls(): void {
    const reading = reader.isOpen()
    const e = !reading && follow.paused && following() && loaded() ? view.extent() : null
    render(
      <>
        {/* First, so that the rail and the message stay above it. */}
        {reading ? readerView() : null}
        {site.get()?.sidePlayer && (
          <RailDock
            collapsed={reading ? win.innerWidth < READER_NARROW : page.crowded()}
            status={state.status} loaded={loaded()} speed={(settings ?? DEFAULT_SETTINGS).speed}
            reading={reading} onReader={reader.toggle}
            onToggle={toggle} onPrev={() => move('cmd/prev')} onNext={() => move('cmd/next')}
            onOpenPanel={() => send({ type: 'page/open-panel' })} onClose={close}
          />
        )}
        {page.paragraphButton()}
        {state.notice && <Notice message={state.notice} onDismiss={dismissByUser} />}
        <ScrollToListening
          visible={!!e} direction={e && e.top < 0 ? 'up' : 'down'} word={listeningWord()}
          onClick={byUser(() => { follow.resume(); view.scrollTo() })}
        />
      </>,
      controls,
    )
  }

  function redraw(): void {
    page.updateBar() // first: inserting it moves the text the bands are measured from
    page.drawHover()
    marks.draw()
    updateWord()
    renderControls()
  }

  const remeasure = (): void => {
    // Nothing drawn, nothing to measure.
    if ((state.current === null && !page.active()) || frame !== null) return
    frame = win.requestAnimationFrame(() => {
      frame = null
      if (!host.isConnected) return
      marks.draw()
      page.drawHover()
      view.measureInView()
      renderControls()
    })
  }
  const scrollOptions = { capture: true, passive: true }
  /** A new width (the side panel opening) also decides whether the rail still has room, with or without a read. */
  const onResize = (): void => {
    remeasure()
    if (state.current === null && !page.active()) renderControls()
  }

  /** Our host back in the page, if the page took it out (which may have dropped an open reader view). */
  function reattach(): void {
    if (host.isConnected) return
    doc.documentElement.append(host)
    if (!shown || reader.isOpen()) return
    page.attach()
    redraw()
  }

  function show(): void {
    reattach()
    if (shown) return
    shown = true
    detach = follow.attach()
    page.attach()
    win.addEventListener('scroll', remeasure, scrollOptions)
    win.addEventListener('resize', onResize)
    redraw()
  }

  /** `restore`: see the reader view's close. */
  function hide(restore = true): void {
    reader.close(restore)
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

  const unsubscribe = follow.subscribe(() => { if (state.current !== null) renderControls() })

  // A page kept in the back/forward cache comes back as it was left, but its read is over (the worker stops it on
  // navigation) and another tab may be reading by then: forget it all, or the rail would control that read.
  function forget(): void {
    forgetRead(state)
    hide(false)
  }
  const onPageHide = byUser(forget)
  win.addEventListener('pagehide', onPageHide)

  function apply(s: Settings): void {
    const first = settings === null
    settings = s
    untheme()
    untheme = applyTheme(root, s, win)
    page.theme(s)
    redraw()
    if (first) followSentence()
  }
  const unwatch = watchSettings(apply)
  site.start()

  return {
    show,
    hide: () => hide(),
    setRead(next) {
      page.reset()
      startRead(state, next)
      resumeFollow()
      redraw()
    },
    setPreview(build) {
      page.setPreview(build)
      redraw()
    },
    onEvent(evt) {
      if (shown) reattach() // the page replaced its content
      const change = applyEvent(state, evt)
      if (change === 'word') updateWord()
      else if (change === 'controls') renderControls()
      else if (change === 'doc') {
        updateWord()
        renderControls()
      } else if (change === 'sentence') {
        followSentence()
        view.measureInView()
        redraw()
        reader.sentence() // after drawing: it looks for the sentence just marked
      } else if (change) {
        if (change === 'stopped') {
          resumeFollow()
          follow.setInView(true)
        }
        redraw()
      }
    },
    destroy() {
      win.removeEventListener('pagehide', onPageHide)
      hide()
      unsubscribe()
      untheme()
      render(null, controls)
      page.destroy()
      // Last, and each on its own: after an extension reload chrome.storage is gone and these throw (their listeners
      // went with it).
      for (const stop of [unwatch, site.destroy]) {
        try { stop() } catch { /* nothing left to stop */ }
      }
    },
  }
}

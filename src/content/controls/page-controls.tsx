// What reading offers on the page itself, wired to one read: the hover tint and click-to-jump, paragraph play and the
// listening bar. Without a loaded read the last two work from a preview extraction of the page.
import type { PageRequest, PlaybackCommand } from '../../shared/messages'
import type { Settings } from '../../shared/settings'
import type { SiteSettings } from '../../shared/site-settings'
import type { PlaybackStatus } from '../../shared/types'
import type { ReaderDoc } from '../../text/extract'
import type { createBands } from '../reading/bands'
import { createListenBar, listenLabel, listenTitle } from './listen-bar'
import { createParagraphHover, firstItem, ParagraphPlay, playPosition } from './paragraph-play'
import { attachPointer, itemAtPoint, pageHandles, type PagePoint } from './pointer'
import { createPreview, type BuildPreview } from './preview'
import { createRailSpace } from './rail-space'

export interface PageControlsDeps {
  win: Window
  bands: ReturnType<typeof createBands>
  send(msg: PlaybackCommand | PageRequest): void
  state(): {
    shown: boolean; loaded: boolean; status: PlaybackStatus; read: ReaderDoc | null; settings: Settings | null
    /** Null until known: neither the bar nor paragraph play before that. */
    site: SiteSettings | null
    /** The reader view is over the page (the pointer is then detached): the listening bar is hidden. */
    reading: boolean
  }
  /** The user moved the reading from the page: follow it again and drop an old error message. */
  onMove(): void
  /** Play, pause or resume, as the rail's main button. */
  onToggle(): void
  /** The paragraph button appeared, moved or went: render again. */
  onChange(): void
  /** The preview changed, so the listening bar may: redraw everything. */
  onRedraw(): void
}

/** Where sentence `index` of `from` is in `to`: the same text in the same block, counted the same way. */
function sameSentence(from: ReaderDoc, index: number, to: ReaderDoc): number | null {
  const matches = (doc: ReaderDoc): number[] => doc.items.flatMap((item, i) =>
    doc.blocks[i] === from.blocks[index] && item.text === from.items[index]!.text ? [i] : [])
  return matches(to)[matches(from).indexOf(index)] ?? null
}

/** How often a page with nothing to read yet is looked at again without the user doing anything. */
const RETRIES = 5

export function createPageControls(deps: PageControlsDeps) {
  const { win, bands, send, state } = deps
  const bar = createListenBar(win)
  const preview = createPreview()
  const paragraph = createParagraphHover(win)
  let pointer: ReturnType<typeof attachPointer> | null = null
  let hovered: number | null = null // the sentence tinted under the pointer
  const crowded = createRailSpace(win)
  let building = false // there is a way to build the preview
  let barDoc: ReaderDoc | null = null // the preview the listening bar was last updated from
  let retry: number | null = null
  let retries = 0
  const stopRetry = (): void => {
    if (retry !== null) win.clearTimeout(retry)
    retry = null
  }

  /** The read that is loaded, else what reading the page would read; nothing until the settings are known. */
  const source = (): ReaderDoc | null => {
    const { shown, loaded, read, settings } = state()
    return !shown || !settings ? null : loaded ? read : preview.get(settings.skipClutter)
  }
  /** Hover tint and click-to-jump need a loaded read and the setting. */
  const clickable = (): ReaderDoc | null => {
    const { shown, loaded, read, settings } = state()
    return shown && loaded && settings?.clickToListen ? read : null
  }
  const drawHover = (): void => {
    const range = hovered === null ? undefined : clickable()?.ranges[hovered]
    if (!range) hovered = null
    bands.draw('hover', range ?? [])
  }
  function onPoint(point: PagePoint | null): void {
    const target = clickable()
    let next = target && point && !point.own && !point.interactive ? itemAtPoint(target, point.x, point.y, win) : null
    if (next !== null && pageHandles(point!, target!.blocks[next]!)) next = null
    if (next !== hovered) {
      hovered = next
      drawHover()
    }
    // Also while it stays on one paragraph: the page can shift under the button with no scroll or resize.
    const from = state().site?.paragraphPlay ? source() : null
    if (paragraph.move(from, point) || paragraph.at) deps.onChange()
    const { shown, settings } = state()
    if (shown && settings && preview.get(settings.skipClutter) !== barDoc) deps.onRedraw()
  }
  function jump(index: number): void {
    deps.onMove()
    send({ type: 'cmd/jump', index })
  }
  function playParagraph(): void {
    const at = paragraph.at
    const { loaded, read, settings } = state()
    // A start index must be of the page as the worker is about to extract it, which may have changed since the hover.
    const target = loaded ? read : settings && preview.fresh(settings.skipClutter)
    const index = at && target ? firstItem(target, at) : null
    if (index === null) return
    if (loaded) return jump(index)
    deps.onMove()
    send({ type: 'page/read', startIndex: index })
  }
  /** Reads from sentence `index` of `from`, the document the reader view is showing. */
  function playSentence(from: ReaderDoc, index: number): void {
    const { loaded, read, settings } = state()
    if (loaded) {
      if (from === read) jump(index)
      return
    }
    // As in playParagraph: the index must be of the page as it is now.
    const fresh = settings && preview.fresh(settings.skipClutter)
    const at = fresh ? sameSentence(from, index, fresh) : null
    if (at === null) return deps.onRedraw() // what was clicked is out of date: show the page as it now is
    deps.onMove()
    send({ type: 'page/read', startIndex: at })
  }

  return {
    /** The read that is loaded, else what reading the page would read. */
    source,
    playSentence,
    attach(): void {
      retries = 0
      pointer ??= attachPointer(win, { clickable, onJump: jump, onPoint })
    },
    detach(): void {
      pointer?.detach()
      pointer = null
      hovered = null
      paragraph.clear()
      stopRetry()
    },
    setPreview(build: BuildPreview): void {
      preview.set(build)
      building = true
      retries = 0
    },
    /** A new read: what was hovered or about to be jumped to belongs to the old one. */
    reset(): void {
      pointer?.cancel()
      hovered = null
    },
    /** Something is hovered, so a scroll or resize has to redraw. */
    active: (): boolean => hovered !== null || paragraph.at !== null,
    drawHover,
    /** The listening bar. It is in the page's flow, so call this before measuring any band. */
    updateBar(): void {
      const { shown, loaded, status, settings, site, reading } = state()
      bar.hidden(reading)
      const page = shown && settings ? preview.get(settings.skipClutter) : null
      barDoc = page
      // Nothing to read yet: content may arrive after the layer is shown.
      if (building && shown && settings && !page && retry === null && retries < RETRIES) {
        retry = win.setTimeout(() => {
          retry = null
          retries++
          deps.onRedraw()
        }, preview.gap()) // no sooner: the preview would not be built again
      }
      const offered = site?.listeningBar ? page : null
      bar.update(
        listenTitle(win.document, offered),
        offered && {
          label: listenLabel(offered, settings!.speed, status, loaded),
          busy: status === 'loading' || status === 'playing',
          read: offered.blocks,
          onClick: deps.onToggle,
        },
      )
    },
    paragraphButton() {
      const from = state().site?.paragraphPlay ? source() : null
      const at = from && paragraph.at ? playPosition(from, paragraph.at, win) : null
      return at && <ParagraphPlay {...at} onClick={playParagraph} />
    },
    /** The rail would cover the text being read (or readable). */
    crowded: (): boolean => crowded(source()),
    theme: bar.theme,
    destroy(): void {
      stopRetry()
      bar.destroy()
    },
  }
}

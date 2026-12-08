// "Listen · N min" under the page's title: in the page's flow, so it covers nothing, inside its own shadow host
// (<speakaloud-listen>, never read: extraction skips speakaloud-* elements).
import { render } from 'preact'
import { estimateSeconds, wordsRemaining } from '../../shared/reading-math'
import type { PlaybackStatus } from '../../shared/types'
import type { ReaderDoc } from '../../text/extract'
import { Icon } from '../../ui/kit/icons'
import { applyTheme, type Appearance } from '../../ui/kit/theme'
import { byUser } from '../by-user'
import css from '../overlay.css?inline'

const HOST = 'speakaloud-listen'

/** The page's first h1, when `page` reads it. */
export function listenTitle(doc: Document, page: ReaderDoc | null): Element | null {
  const h1 = doc.querySelector('h1')
  return h1 && page?.blocks.some((b) => h1.contains(b)) ? h1 : null
}

export function listenLabel(page: ReaderDoc, speed: number, status: PlaybackStatus, loaded: boolean): string {
  if (loaded) return status === 'loading' || status === 'playing' ? 'Pause' : 'Resume'
  const minutes = Math.max(1, Math.round(estimateSeconds(wordsRemaining(page.items, 0), speed) / 60))
  return `Listen · ${minutes} min`
}

/** Whether `el` puts its children beside each other: a flex row, or a grid not known to be a single column. */
function inRows(style: CSSStyleDeclaration): boolean {
  if (style.display === 'flex' || style.display === 'inline-flex') return !style.flexDirection.startsWith('column')
  if (style.display !== 'grid' && style.display !== 'inline-grid') return false
  return !/^[\d.]+px$/.test(style.gridTemplateColumns.replace(/\[[^\]]*\]/g, '').trim())
}

/** The title with its subtitles: its <hgroup>, when it has one. */
const titleGroup = (title: Element): Element => title.closest('hgroup') ?? title

/**
 * What the bar goes after: the title group, or the link around it, or the title row holding it (a bar inside a row
 * would squeeze in beside the title). Never <body>, and never a container that also holds text that is read outside
 * the title group (a grid or wrapping row around the whole article): after that, the bar would be below the article.
 */
function titleAnchor(win: Window, title: Element, read: Element[]): Element {
  const group = titleGroup(title)
  const holdsText = (el: Element): boolean => read.some((b) => el.contains(b) && !group.contains(b))
  let anchor = group.closest('a') ?? group
  for (let p = anchor.parentElement; p && p !== win.document.body; p = p.parentElement) {
    if (!inRows(win.getComputedStyle(p)) || holdsText(p)) break
    anchor = p
  }
  return anchor
}

/** The layout put the bar under the first text that follows the title (grid areas, `order`, tall floats, …). */
function belowText(host: Element, title: Element, read: Element[]): boolean {
  const group = titleGroup(title)
  const first = read.find((b) => !group.contains(b) && group.compareDocumentPosition(b) === Node.DOCUMENT_POSITION_FOLLOWING)
  if (!first) return false
  const bar = host.getBoundingClientRect()
  const text = first.getBoundingClientRect()
  return bar.height > 0 && text.height > 0 && bar.top >= text.bottom
}

export interface BarView {
  label: string
  busy: boolean
  /** The blocks a page read reads: the bar must not end up below them. */
  read: Element[]
  onClick(): void
}

export function createListenBar(win: Window) {
  const doc = win.document
  // A content script from before an extension reload leaves its (dead) bar behind.
  for (const stale of doc.querySelectorAll(HOST)) stale.remove()
  const host = doc.createElement(HOST)
  const shadow = host.attachShadow({ mode: 'open' })
  const style = doc.createElement('style')
  style.textContent = css
  const root = doc.createElement('div')
  root.className = 'os-root'
  const column = doc.createElement('style') // see matchColumn
  shadow.append(style, column, root)
  const content = doc.createElement('div')
  root.append(content)
  let untheme = (): void => {}

  /**
   * In a grid the bar takes the columns of what it follows, or it would be placed beside it, in a gutter. A rule inside
   * the shadow root: the host's reset would override anything set on the element.
   */
  function matchColumn(anchor: Element): void {
    const parent = anchor.parentElement
    let rule = ''
    if (parent && win.getComputedStyle(parent).display.endsWith('grid')) {
      const { gridColumnStart: from, gridColumnEnd: to } = win.getComputedStyle(anchor)
      if (from && to) rule = `:host(${HOST}) { grid-column: ${from} / ${to} !important; }`
    }
    if (column.textContent !== rule) column.textContent = rule
  }

  return {
    /** Puts the bar under `title` (see titleAnchor), or takes it out of the page when null or it cannot be there. */
    update(title: Element | null, view: BarView | null): void {
      if (!title || !view) return host.remove()
      const anchor = titleAnchor(win, title, view.read)
      if (anchor.nextSibling !== host) anchor.after(host)
      matchColumn(anchor)
      render(
        <button
          type="button" class="os-listen"
          // The page may have put its title in something clickable: this click is ours alone.
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); byUser(view.onClick)(e) }}
        >
          <Icon name={view.busy ? 'pause' : 'play'} size={16} />
          <span>{view.label}</span>
        </button>,
        content,
      )
      // Better no bar than one under the text: the rail and paragraph play are still there.
      if (belowText(host, title, view.read)) host.remove()
    },
    /** Out of sight and out of reach, keeping its place: removing it would move the page. */
    hidden(hidden: boolean): void {
      root.style.visibility = hidden ? 'hidden' : ''
    },
    theme(look: Appearance): void {
      untheme()
      untheme = applyTheme(root, look, win)
    },
    destroy(): void {
      untheme()
      render(null, content)
      host.remove()
    },
  }
}

// "Listen · N min" under the page's title: in the page's flow, so it covers nothing, inside its own shadow host
// (<openspeech-listen>, never read: extraction skips openspeech-* elements).
import { render } from 'preact'
import { estimateSeconds, wordsRemaining } from '../../reader/math'
import type { PlaybackStatus } from '../../shared/types'
import type { ReaderDoc } from '../../text/extract'
import { Icon } from '../../ui-kit/icons'
import { applyTheme, type ThemeSetting } from '../../ui-kit/theme'
import css from './overlay.css?inline'

const HOST = 'openspeech-listen'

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
  return !/^[\d.]+px$/.test(style.gridTemplateColumns.trim())
}

/**
 * What the bar goes after: the title, or the link around it, or the title row holding it (a bar inside a row would
 * squeeze in beside the title). Never <body> itself.
 */
function titleAnchor(win: Window, title: Element): Element {
  let anchor = title.closest('a') ?? title
  for (let p = anchor.parentElement; p && p !== win.document.body && inRows(win.getComputedStyle(p)); p = p.parentElement) {
    anchor = p
  }
  return anchor
}

export interface BarView { label: string; busy: boolean; onClick(): void }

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
  shadow.append(style, root)
  const content = doc.createElement('div')
  root.append(content)
  let untheme = (): void => {}

  return {
    /** Puts the bar under `title` (see titleAnchor), or takes it out of the page when null. */
    update(title: Element | null, view: BarView | null): void {
      if (!title || !view) return host.remove()
      const anchor = titleAnchor(win, title)
      if (anchor.nextSibling !== host) anchor.after(host)
      render(
        <button
          type="button" class="os-listen"
          // The page may have put its title in something clickable: this click is ours alone.
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); view.onClick() }}
        >
          <Icon name={view.busy ? 'pause' : 'play'} size={16} />
          <span>{view.label}</span>
        </button>,
        content,
      )
    },
    theme(setting: ThemeSetting): void {
      untheme()
      untheme = applyTheme(root, setting, win)
    },
    destroy(): void {
      untheme()
      render(null, content)
      host.remove()
    },
  }
}

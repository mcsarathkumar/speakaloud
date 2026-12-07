// A book's contents list, in the panel where a PDF has its thumbnails.
import type { JSX } from 'preact'
import type { PageNav } from './PageControls'
import { NARROW } from './Thumbnails'

export interface ContentsSource {
  entries: readonly { label: string; depth: number }[]
  /** Scrolls to entry `index`. */
  go(index: number): void
}

export function Contents(p: { nav: PageNav; source: ContentsSource; onClose(): void }): JSX.Element {
  const pick = (index: number): void => {
    p.source.go(index)
    if (window.matchMedia?.(NARROW).matches) p.onClose()
  }
  return (
    <nav
      id="rd-thumbs"
      class="rd-thumbs rd-contents"
      aria-label="Contents"
      onKeyDown={(e) => {
        if (e.key === 'Escape') p.onClose()
      }}
    >
      {p.source.entries.length === 0 && <p class="rd-contents__empty">This book has no contents list.</p>}
      <ul>
        {p.source.entries.map((entry, i) => (
          <li key={i}>
            <button type="button" style={{ paddingLeft: `${8 + entry.depth * 12}px` }} onClick={() => pick(i)}>
              {entry.label}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}

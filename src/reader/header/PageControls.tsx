// The header's page field ("3 / 20": shows the page in view, Enter jumps, Escape restores) and the zoom
// (ZoomControl.tsx). The field is a native control, so the reader's keys leave it alone (shared/keys.ts).
import type { JSX } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { ZoomControl } from './ZoomControl'
import type { Zoom } from '../zoom'

/** What the header drives (PdfPages). */
export interface PageNav {
  readonly pageCount: number
  /** What a "page" is called here ("Page"). */
  readonly unit?: string
  /** The button back to the normal size: "Fit" (to the width), or a book's "Reset". */
  readonly fit?: { text: string; label: string }
  goToPage(num: number): void
  setZoom(zoom: Zoom): void
  /** How large page `num` is drawn, as a percentage of its real size. */
  percentOf(num: number): number
  /** Calls `cb` after the pages change size; returns the unsubscribe. */
  onResize(cb: () => void): () => void
  onPageInView(cb: (page: number) => void): () => void
}

export function PageControls({ nav }: { nav: PageNav }): JSX.Element {
  const [page, setPage] = useState(1)
  /** What is being typed; null shows the page in view. */
  const [draft, setDraft] = useState<string | null>(null)
  useEffect(() => nav.onPageInView(setPage), [nav])
  const count = nav.pageCount
  const field = useRef<HTMLInputElement>(null)
  /** Enter presses: after each, once the field shows the page again, its text is selected for the next typing. */
  const [entered, setEntered] = useState(0)
  useLayoutEffect(() => {
    if (entered) field.current?.select()
  }, [entered])

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Enter' && e.key !== 'Escape') return
    e.preventDefault()
    const typed = draft?.trim() ?? ''
    if (e.key === 'Enter' && /^\d+$/.test(typed)) nav.goToPage(Math.min(Math.max(1, Number(typed)), count))
    setDraft(null)
    if (e.key === 'Enter') setEntered((n) => n + 1)
  }

  return (
    <>
      <span class="rd-page">
        <input
          ref={field}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          aria-label={nav.unit ?? 'Page'}
          style={{ width: `calc(${Math.max(2, String(count).length)}ch + 18px)` }}
          value={draft ?? String(page)}
          onFocus={(e) => e.currentTarget.select()}
          onInput={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={onKeyDown}
          onBlur={() => setDraft(null)}
        />
        <span class="rd-page__count">/ {count}</span>
      </span>
      <ZoomControl nav={nav} page={page} />
    </>
  )
}

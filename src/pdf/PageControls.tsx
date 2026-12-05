// The header's page field ("3 / 20": shows the page in view, Enter jumps, Escape restores) and zoom select. Both are
// native controls, so the reader's keys leave them alone (reader-keys.ts). Zoom is not stored.
import type { JSX } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { ZOOM_STEPS, type Zoom } from './zoom'

/** What the header drives (PdfPages). */
export interface PageNav {
  readonly pageCount: number
  goToPage(num: number): void
  setZoom(zoom: Zoom): void
  onPageInView(cb: (page: number) => void): () => void
}

export function PageControls({ nav }: { nav: PageNav }): JSX.Element {
  const [page, setPage] = useState(1)
  /** What is being typed; null shows the page in view. */
  const [draft, setDraft] = useState<string | null>(null)
  const [zoom, setZoom] = useState<Zoom>('fit')
  useEffect(() => nav.onPageInView(setPage), [nav])
  const count = nav.pageCount

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Enter' && e.key !== 'Escape') return
    e.preventDefault()
    const typed = draft?.trim() ?? ''
    if (e.key === 'Enter' && /^\d+$/.test(typed)) nav.goToPage(Math.min(Math.max(1, Number(typed)), count))
    setDraft(null)
  }

  return (
    <>
      <span class="rd-page">
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          aria-label="Page"
          style={{ width: `calc(${Math.max(2, String(count).length)}ch + 18px)` }}
          value={draft ?? String(page)}
          onFocus={(e) => e.currentTarget.select()}
          onInput={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={onKeyDown}
          onBlur={() => setDraft(null)}
        />
        <span class="rd-page__count">/ {count}</span>
      </span>
      <select
        class="rd-zoom"
        aria-label="Zoom"
        value={String(zoom)}
        onChange={(e) => {
          const v = e.currentTarget.value
          const next: Zoom = v === 'fit' ? 'fit' : Number(v)
          setZoom(next)
          nav.setZoom(next)
        }}
      >
        <option value="fit">Fit</option>
        {ZOOM_STEPS.map((step) => <option key={step} value={String(step)}>{step}%</option>)}
      </select>
    </>
  )
}

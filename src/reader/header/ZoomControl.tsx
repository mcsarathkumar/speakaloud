// The header's zoom, as in office suites: minus, a horizontal slider, plus, the percentage, and Fit. All native
// controls, so the reader's keys leave them alone (shared/keys.ts). Zoom is not stored.
import type { JSX } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { stepZoom, ZOOM_MAX, ZOOM_MIN, type Zoom } from '../zoom'
import type { PageNav } from './PageControls'

export function ZoomControl({ nav, page }: { nav: PageNav; page: number }): JSX.Element {
  const [zoom, setZoom] = useState<Zoom>('fit')
  // On "Fit" the percentage is the page's own, which changes with the window.
  const [, setResizes] = useState(0)
  useEffect(() => nav.onResize(() => setResizes((n) => n + 1)), [nav])
  const percent = zoom === 'fit' ? nav.percentOf(page) : zoom
  const apply = (next: Zoom): void => {
    setZoom(next)
    nav.setZoom(next)
  }
  return (
    <span class="rd-zoom">
      <button type="button" class="rd-zoom__btn" aria-label="Zoom out" disabled={percent <= ZOOM_MIN}
        onClick={() => apply(stepZoom(percent, -1))}>−</button>
      <input type="range" class="os-range rd-zoom__slider" aria-label="Zoom" aria-valuetext={`${percent}%`}
        min={ZOOM_MIN} max={ZOOM_MAX} step={5} value={percent}
        onInput={(e) => apply(Number(e.currentTarget.value))} />
      <button type="button" class="rd-zoom__btn" aria-label="Zoom in" disabled={percent >= ZOOM_MAX}
        onClick={() => apply(stepZoom(percent, 1))}>+</button>
      <span class="rd-zoom__value">{percent}%</span>
      <button type="button" class="rd-zoom__btn rd-zoom__fit" aria-label={nav.fit?.label ?? 'Fit to width'} aria-pressed={zoom === 'fit'}
        onClick={() => apply('fit')}>{nav.fit?.text ?? 'Fit'}</button>
    </span>
  )
}

import type { JSX } from 'preact'
import { snapToStep } from './Slider'

export interface VerticalSliderProps {
  value: number
  min: number
  max: number
  step: number
  onChange(v: number): void
  label: string
  ticks?: number
  format?(v: number): string
}

/** A native range input laid out vertically with `writing-mode: vertical-lr; direction: rtl` (max on top),
 *  so keyboard, pointer, touch and screen-reader behaviour are all the browser's own. */
export function VerticalSlider(p: VerticalSliderProps): JSX.Element {
  const ticks = p.ticks && p.ticks > 1 ? p.ticks : 0
  /** How full the slider is (0-100%), for hosts that draw it as a filled bar. */
  const fill = p.max > p.min ? Math.min(100, Math.max(0, ((p.value - p.min) / (p.max - p.min)) * 100)) : 0
  return (
    <div class="os-vslider">
      <input
        type="range"
        class="os-range os-range--vertical"
        aria-label={p.label}
        aria-orientation="vertical"
        min={p.min}
        max={p.max}
        step={p.step}
        value={p.value}
        aria-valuetext={p.format?.(p.value)}
        style={{ '--os-range-fill': `${Math.round(fill * 10) / 10}%` }}
        onInput={(e) => p.onChange(snapToStep(Number(e.currentTarget.value), p.min, p.max, p.step))}
      />
      {ticks ? (
        <div class="os-vslider__ticks" aria-hidden="true">
          {Array.from({ length: ticks }, (_, i) => <span key={i} class="os-vslider__tick" />)}
        </div>
      ) : null}
    </div>
  )
}

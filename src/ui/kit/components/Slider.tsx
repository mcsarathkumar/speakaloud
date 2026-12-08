import type { JSX } from 'preact'

/** Clamp to [min, max] and round to the nearest step from min, trimming float noise (0.05 steps). */
export function snapToStep(v: number, min: number, max: number, step: number): number {
  const clamped = Math.min(max, Math.max(min, v))
  const decimals = (String(step).split('.')[1] ?? '').length
  const snapped = min + Math.round((clamped - min) / step) * step
  return Math.min(max, Math.max(min, Number(snapped.toFixed(decimals))))
}

export interface SliderProps {
  value: number
  min: number
  max: number
  step: number
  onChange(v: number): void
  label: string
  format?(v: number): string
}

export function Slider(p: SliderProps): JSX.Element {
  return (
    <div class="os-slider">
      <input
        type="range"
        class="os-range"
        aria-label={p.label}
        min={p.min}
        max={p.max}
        step={p.step}
        value={p.value}
        aria-valuetext={p.format?.(p.value)}
        onInput={(e) => p.onChange(snapToStep(Number(e.currentTarget.value), p.min, p.max, p.step))}
      />
      {p.format ? <output class="os-slider__value">{p.format(p.value)}</output> : null}
    </div>
  )
}

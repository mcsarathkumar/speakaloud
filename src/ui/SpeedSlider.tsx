// Playback speed control. Props-driven: no chrome.* here.
import { useState } from 'preact/hooks'
import { clampSpeed } from '../shared/settings'

export interface SpeedSliderProps {
  value: number
  onChange(n: number): void
}

let seq = 0

export function SpeedSlider({ value, onChange }: SpeedSliderProps) {
  const [id] = useState(() => `speed-${++seq}`)
  const v = clampSpeed(value)
  return (
    <div class="speed-slider">
      <label for={id}>Speed</label>
      <input
        id={id}
        type="range"
        min="0.5"
        max="3"
        step="0.1"
        value={String(v)}
        onInput={(e) => onChange(clampSpeed(Math.round(Number((e.currentTarget as HTMLInputElement).value) * 10) / 10))}
      />
      <output for={id} aria-live="polite">{`${v.toFixed(1)}×`}</output>
    </div>
  )
}

import type { JSX } from 'preact'
import { Chip, IconButton, Popover, Toggle, VerticalSlider } from '../../ui/kit/components'
import {
  AUTO_SPEED_WORDS, SPEED_MAX, SPEED_MIN, SPEED_PRESETS, SPEED_STEP,
  estimateSeconds, formatDuration, speedLabel, stepSpeed,
} from '../../shared/reading-math'

export interface SpeedPopoverProps {
  open: boolean
  onClose(): void
  anchor: HTMLElement | null
  /** Kept clear by the popover (the player pill). */
  avoid?: HTMLElement | null
  speed: number
  onSpeed(v: number): void
  wordsLeft: number
  autoSpeed: boolean
  onAutoSpeed(v: boolean): void
  /** No auto speed switch (the host does not act on it). */
  hideAutoSpeed?: boolean
}

/** "1.25×", "2×", "0.5×": at most two decimals, trailing zeros trimmed. */
const fmt = (v: number): string => `${Number(v.toFixed(2))}×`
/** Compare on the 0.05 grid so 1.2000000001 still matches the 1.2 preset. */
const sameSpeed = (a: number, b: number): boolean => Math.round(a * 20) === Math.round(b * 20)

export function SpeedPopover(p: SpeedPopoverProps): JSX.Element | null {
  const left = p.wordsLeft > 0 ? formatDuration(estimateSeconds(p.wordsLeft, p.speed)) : null
  return (
    <Popover open={p.open} onClose={p.onClose} anchor={p.anchor} avoid={p.avoid} label="Playback speed" placement="top">
      <div class="rd-speed">
        <div class="rd-speed__head">
          <div>
            <div class="rd-speed__title">{speedLabel(p.speed)}</div>
            {left ? <div class="rd-speed__sub">About {left} left</div> : null}
          </div>
          <IconButton icon="x" label="Close speed" size="sm" onClick={p.onClose} />
        </div>
        <div class="rd-speed__main">
          <div class="rd-speed__controls">
            <div class="rd-speed__stepper">
              <IconButton icon="minus" label="Slower" disabled={p.speed <= SPEED_MIN} onClick={() => p.onSpeed(stepSpeed(p.speed, -1))} />
              <span class="rd-speed__value">{fmt(p.speed)}</span>
              <IconButton icon="plus" label="Faster" disabled={p.speed >= SPEED_MAX} onClick={() => p.onSpeed(stepSpeed(p.speed, 1))} />
            </div>
            <div class="rd-speed__presets">
              {SPEED_PRESETS.map((s) => (
                <Chip key={s} label={fmt(s)} selected={sameSpeed(s, p.speed)} onClick={() => p.onSpeed(s)} />
              ))}
            </div>
          </div>
          <VerticalSlider value={p.speed} min={SPEED_MIN} max={SPEED_MAX} step={SPEED_STEP} label="Speed" ticks={9} format={(v) => `${fmt(v)} speed`} onChange={p.onSpeed} />
        </div>
        {!p.hideAutoSpeed && (
          <Toggle
            checked={p.autoSpeed}
            onChange={p.onAutoSpeed}
            label="Speed up automatically"
            description={`Gets a little faster every ${AUTO_SPEED_WORDS} words`}
          />
        )}
      </div>
    </Popover>
  )
}

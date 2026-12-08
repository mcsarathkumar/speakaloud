// The colour themes as "Aa" chips: a radio group with one tab stop; arrow keys move and wrap, selection follows focus.
import type { JSX } from 'preact'
import { CURSOR_COLORS, type CursorColor } from '../../../shared/settings'

const NAMES: Record<CursorColor, string> = { blue: 'Blue', pink: 'Pink', red: 'Red', green: 'Green', orange: 'Orange' }

export function ColorSwatches(p: { label: string; value: CursorColor; onChange(c: CursorColor): void }): JSX.Element {
  const onKeyDown = (e: KeyboardEvent, from: number): void => {
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!delta) return
    e.preventDefault()
    const next = (from + delta + CURSOR_COLORS.length) % CURSOR_COLORS.length
    const group = (e.currentTarget as HTMLElement).parentElement
    p.onChange(CURSOR_COLORS[next]!)
    group?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus()
  }
  return (
    <div class="os-swatches" role="radiogroup" aria-label={p.label}>
      {CURSOR_COLORS.map((c, i) => (
        <button
          key={c}
          type="button"
          role="radio"
          class="os-swatch"
          aria-label={NAMES[c]}
          aria-checked={c === p.value}
          title={NAMES[c]}
          tabIndex={c === p.value ? 0 : -1}
          onClick={() => p.onChange(c)}
          onKeyDown={(e) => onKeyDown(e, i)}
        >
          <span class="os-swatch__chip" data-swatch={c} aria-hidden="true">Aa</span>
        </button>
      ))}
    </div>
  )
}

import type { JSX } from 'preact'
import { useRef } from 'preact/hooks'
import { Icon, type IconName } from '../icons'

export interface SegmentedProps<T extends string> {
  value: T
  options: { value: T; label: string; icon?: IconName }[]
  onChange(v: T): void
  label: string
}

/** Radio group with a roving tabindex; arrow keys move and wrap, selection follows focus. */
export function Segmented<T extends string>(p: SegmentedProps<T>): JSX.Element {
  const group = useRef<HTMLDivElement>(null)
  const move = (from: number, delta: number): void => {
    const n = p.options.length
    const next = (from + delta + n) % n
    p.onChange(p.options[next]!.value)
    group.current?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus()
  }
  const current = Math.max(0, p.options.findIndex((o) => o.value === p.value))
  return (
    <div class="os-segmented" role="radiogroup" aria-label={p.label} ref={group}>
      {p.options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          class="os-segmented__opt"
          aria-checked={o.value === p.value}
          tabIndex={i === current ? 0 : -1}
          onClick={() => p.onChange(o.value)}
          onKeyDown={(e) => {
            const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
            if (d) { e.preventDefault(); move(i, d) }
          }}
        >
          {o.icon ? <Icon name={o.icon} size={16} /> : null}
          <span>{o.label}</span>
        </button>
      ))}
    </div>
  )
}

import type { JSX } from 'preact'

export function Chip(p: { label: string; selected?: boolean; onClick(): void }): JSX.Element {
  return (
    <button type="button" class="os-chip" aria-pressed={!!p.selected} onClick={() => p.onClick()}>
      {p.label}
    </button>
  )
}

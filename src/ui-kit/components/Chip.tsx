import type { JSX } from 'preact'

export interface ChipProps { label: string; selected?: boolean; onClick(): void }

export function Chip(p: ChipProps): JSX.Element {
  return (
    <button type="button" class="os-chip" aria-pressed={!!p.selected} onClick={() => p.onClick()}>
      {p.label}
    </button>
  )
}

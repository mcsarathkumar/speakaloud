import type { JSX } from 'preact'
import { Icon, type IconName } from '../icons'

export interface IconButtonProps {
  icon: IconName
  label: string
  onClick(event: Event): void
  disabled?: boolean
  pressed?: boolean
  /** A button that opens something: aria-haspopup, with `expanded` for whether it is open. */
  hasPopup?: 'dialog'
  expanded?: boolean
  /** The id of the element this button shows or hides (aria-controls). */
  controls?: string
  size?: 'sm' | 'md' | 'lg'
  variant?: 'plain' | 'solid' | 'accent'
  id?: string
}

const ICON_PX = { sm: 16, md: 20, lg: 26 } as const

export function IconButton(p: IconButtonProps): JSX.Element {
  const size = p.size ?? 'md'
  return (
    <button
      type="button"
      id={p.id}
      class={`os-iconbtn os-iconbtn--${size} os-iconbtn--${p.variant ?? 'plain'}`}
      aria-label={p.label}
      title={p.label}
      aria-pressed={p.pressed}
      aria-haspopup={p.hasPopup}
      aria-expanded={p.expanded}
      aria-controls={p.controls}
      disabled={p.disabled}
      onClick={(e) => { if (!p.disabled) p.onClick(e) }}
    >
      <Icon name={p.icon} size={ICON_PX[size]} />
    </button>
  )
}

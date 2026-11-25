import type { JSX } from 'preact'
import { Icon, type IconName } from '../icons'

export interface IconButtonProps {
  icon: IconName
  label: string
  onClick(): void
  disabled?: boolean
  pressed?: boolean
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
      aria-pressed={p.pressed === undefined ? undefined : p.pressed}
      disabled={p.disabled}
      onClick={() => { if (!p.disabled) p.onClick() }}
    >
      <Icon name={p.icon} size={ICON_PX[size]} />
    </button>
  )
}

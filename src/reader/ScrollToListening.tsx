// A small floating button above the player pill, shown while the sentence being read is off screen. Props-driven.
import type { JSX } from 'preact'
import { Icon } from '../ui-kit/icons'

/** `direction`: where the sentence is from here (the arrow points that way); down by default. */
export function ScrollToListening(p: { visible: boolean; onClick(): void; direction?: 'up' | 'down' }): JSX.Element | null {
  if (!p.visible) return null
  return (
    <button type="button" class="rd-scroll-to" data-direction={p.direction ?? 'down'} onClick={p.onClick}>
      <Icon name="arrow-down-to-line" size={16} />
      <span>Scroll to listening</span>
    </button>
  )
}

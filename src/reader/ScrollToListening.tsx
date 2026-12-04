// A small tab on top of the player pill, shown while the sentence being read is off screen: a chevron pointing to it
// and its first word, named and titled "Scroll to listening". Props-driven.
import type { JSX } from 'preact'
import { Icon } from '../ui-kit/icons'

/** `direction`: where the sentence is from here (the arrow points that way); down by default. */
export function ScrollToListening(p: {
  visible: boolean; onClick(): void; direction?: 'up' | 'down'; word?: string
}): JSX.Element | null {
  if (!p.visible) return null
  return (
    <button
      type="button" class="rd-scroll-to" data-direction={p.direction ?? 'down'} aria-label="Scroll to listening"
      title="Scroll to listening" onClick={p.onClick}
    >
      <Icon name="chevron-down" size={18} />
      {p.word && <span class="rd-scroll-to__word">{p.word}</span>}
    </button>
  )
}

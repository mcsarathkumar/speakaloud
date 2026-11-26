// The header's "Shortcuts" button and the dialog it opens. The dialog is rendered by the shell outside the sticky header:
// the header makes its own stacking context (z-index 20), which would put a dialog inside it under the player pill (30).
// The settings menu (phase 1, task 6) takes over opening the dialog.
import type { JSX } from 'preact'
import { ShortcutsDialog } from '../reader/ShortcutsDialog'
import { useToggleShortcut } from '../reader/use-toggle-shortcut'
import { currentPlatform } from '../ui/platform'

export function ShortcutsButton(p: { onOpen(): void }): JSX.Element {
  return <button type="button" class="rd-btn rd-header__shortcuts" onClick={p.onOpen}>Shortcuts</button>
}

export function ShortcutsHost(p: { open: boolean; onClose(): void }): JSX.Element {
  const shortcut = useToggleShortcut(p.open)
  return <ShortcutsDialog open={p.open} onClose={p.onClose} togglePlayShortcut={shortcut} mac={currentPlatform() === 'mac'} />
}

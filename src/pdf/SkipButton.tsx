// The header's "Auto-Skip" button and the dialog it opens. Like the Shortcuts dialog, the dialog is rendered by the
// shell outside the sticky header (the header is its own stacking context, under the player pill). The settings menu
// (phase 1, task 6) takes over opening it. The skip settings change through the saved settings only (useSettings).
import type { JSX } from 'preact'
import { SkipDialog } from '../reader/SkipDialog'
import type { SkipSettings } from '../shared/settings'

export function SkipButton(p: { onOpen(): void }): JSX.Element {
  return <button type="button" class="rd-btn rd-header__skip" onClick={p.onOpen}>Auto-Skip</button>
}

export function SkipHost(p: { open: boolean; onClose(): void; skip: SkipSettings; onChange(next: SkipSettings): void }): JSX.Element {
  return <SkipDialog open={p.open} onClose={p.onClose} skip={p.skip} onChange={p.onChange} />
}

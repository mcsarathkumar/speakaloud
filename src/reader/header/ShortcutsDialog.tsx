import type { JSX } from 'preact'
import { Dialog } from '../../ui/kit/components'

export interface ShortcutsDialogProps {
  open: boolean
  onClose(): void
  /** The `toggle-play` command's shortcut ('Alt+A' by default, '' when the user cleared it). */
  togglePlayShortcut: string
  mac: boolean
}

/** Alt and Shift show as their symbols on a Mac. */
const show = (combo: string, mac: boolean): string => (mac ? combo.replace(/\bAlt\+/g, '⌥').replace(/\bShift\+/g, '⇧') : combo)

export function ShortcutsDialog(p: ShortcutsDialogProps): JSX.Element | null {
  const toggle = p.togglePlayShortcut.trim() ? show(p.togglePlayShortcut.trim(), p.mac) : 'not set'
  const rows: [string, string][] = [
    ['Play or pause', `Space or ${toggle}`],
    ['Slower by 0.05×', show('Alt+S', p.mac)],
    ['Faster by 0.05×', show('Alt+D', p.mac)],
    ['Previous sentence', show('Alt+W', p.mac)],
    ['Next sentence', show('Alt+E', p.mac)],
    ['Previous paragraph', show('Alt+Shift+W', p.mac)],
    ['Next paragraph', show('Alt+Shift+E', p.mac)],
  ]
  return (
    <Dialog
      open={p.open}
      onClose={p.onClose}
      title="Keyboard shortcuts"
      footer={<p class="rd-shortcuts__note">Change the play and pause shortcut at chrome://extensions/shortcuts</p>}
    >
      <dl class="rd-shortcuts">
        {rows.map(([label, keys]) => (
          <div class="rd-shortcuts__row" key={label}>
            <dt class="rd-shortcuts__label">{label}</dt>
            <dd class="rd-shortcuts__keys">{keys}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  )
}

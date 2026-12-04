// The viewer's header (the file title and the Settings button), the settings menu and the two dialogs it opens. The
// menu and the dialogs are rendered outside the sticky header: the header makes its own stacking context (z-index 20),
// which would put them under the player pill (30). Settings change through the saved settings only (useSettings).
import type { JSX } from 'preact'
import { useRef, useState } from 'preact/hooks'
import { SettingsMenu } from '../reader/SettingsMenu'
import { ShortcutsDialog } from '../reader/ShortcutsDialog'
import { SkipDialog } from '../reader/SkipDialog'
import { useToggleShortcut } from '../reader/use-toggle-shortcut'
import type { Settings } from '../shared/settings'
import { currentPlatform } from '../ui/platform'
import { IconButton } from '../ui-kit/components'

/** The shortcuts dialog with the user's current play/pause shortcut and platform. */
export function ShortcutsHost(p: { open: boolean; onClose(): void }): JSX.Element {
  const shortcut = useToggleShortcut(p.open)
  return <ShortcutsDialog open={p.open} onClose={p.onClose} togglePlayShortcut={shortcut} mac={currentPlatform() === 'mac'} />
}

export interface ReaderHeaderProps {
  /** The file name. */
  title: string
  settings: Settings
  update(patch: Partial<Settings>): void
  /** The Auto-Skip dialog: held by the shell, whose "everything is skipped" card opens it too. */
  skipOpen: boolean
  onSkipOpen(open: boolean): void
}

export function ReaderHeader(p: ReaderHeaderProps): JSX.Element {
  const [menuOpen, setMenuOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const actions = useRef<HTMLDivElement>(null)
  return (
    <>
      <header class="rd-header">
        <h1 class="rd-header__title" title={p.title}>{p.title}</h1>
        <div class="rd-header__actions" ref={actions}>
          <IconButton icon="ellipsis" label="Settings" hasPopup="dialog" expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)} />
        </div>
      </header>
      <SettingsMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        anchor={actions.current?.querySelector('button') ?? null}
        settings={p.settings}
        update={p.update}
        onOpenSkip={() => p.onSkipOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />
      <ShortcutsHost open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <SkipDialog open={p.skipOpen} onClose={() => p.onSkipOpen(false)} skip={p.settings.skip} onChange={(skip) => p.update({ skip })} />
    </>
  )
}

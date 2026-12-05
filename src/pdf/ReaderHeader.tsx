// The viewer's header (the file title, the page and zoom controls, the Settings button), the settings menu and the dialog it opens. The
// menu and the dialog are rendered outside the sticky header: the header makes its own stacking context (z-index 20),
// which would put them under the player pill (30). Settings change through the saved settings only (useSettings).
import type { JSX } from 'preact'
import { useRef, useState } from 'preact/hooks'
import { SettingsMenu } from '../reader/SettingsMenu'
import { ShortcutsDialog } from '../reader/ShortcutsDialog'
import { useToggleShortcut } from '../reader/use-toggle-shortcut'
import type { Settings } from '../shared/settings'
import { currentPlatform } from '../ui/platform'
import { IconButton } from '../ui-kit/components'
import { PageControls, type PageNav } from './PageControls'

/** The shortcuts dialog with the user's current play/pause shortcut and platform. */
export function ShortcutsHost(p: { open: boolean; onClose(): void }): JSX.Element {
  const shortcut = useToggleShortcut(p.open)
  return <ShortcutsDialog open={p.open} onClose={p.onClose} togglePlayShortcut={shortcut} mac={currentPlatform() === 'mac'} />
}

export interface ReaderHeaderProps {
  /** The file name. */
  title: string
  /** The pages, once they are all there (none while loading or after a load problem). */
  view?: PageNav | null
  settings: Settings
  update(patch: Partial<Settings>): void
}

export function ReaderHeader(p: ReaderHeaderProps): JSX.Element {
  const [menuOpen, setMenuOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const actions = useRef<HTMLDivElement>(null)
  return (
    <>
      <header class="rd-header">
        <h1 class="rd-header__title" title={p.title}>{p.title}</h1>
        {p.view && (
          <div class="rd-header__tools">
            <PageControls nav={p.view} />
          </div>
        )}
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
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />
      <ShortcutsHost open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </>
  )
}

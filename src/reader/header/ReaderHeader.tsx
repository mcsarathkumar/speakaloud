// The viewer's header (the file title, the page and zoom controls, the Settings button), the settings menu and the dialog it opens. The
// menu and the dialog are rendered outside the fixed header: the header makes its own stacking context (z-index 20),
// which would put them under the player pill (30). Settings change through the saved settings only (useSettings).
import type { JSX } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { SettingsMenu } from './SettingsMenu'
import { ShortcutsDialog } from './ShortcutsDialog'
import { useToggleShortcut } from './use-toggle-shortcut'
import type { Settings } from '../../shared/settings'
import { currentPlatform } from '../../ui/platform'
import { IconButton } from '../../ui/kit/components'
import { Icon } from '../../ui/kit/icons'
import { LIBRARY_PATH } from '../../library/open-reader'
import { PageControls, type PageNav } from './PageControls'
import { SearchBar, type SearchNav } from './SearchBar'
import { NARROW, Thumbnails, type ThumbSource } from './Thumbnails'
import { Contents, type ContentsSource } from './Contents'

/** The shortcuts dialog with the user's current play/pause shortcut and platform. */
export function ShortcutsHost(p: { open: boolean; onClose(): void }): JSX.Element {
  const shortcut = useToggleShortcut(p.open)
  return <ShortcutsDialog open={p.open} onClose={p.onClose} togglePlayShortcut={shortcut} mac={currentPlatform() === 'mac'} />
}

/** What the header drives: the page and zoom controls, the search in the file and the side panel (thumbnails of a PDF, a book's contents). */
export type ViewerNav = PageNav & { search?: SearchNav; thumbs?: ThumbSource; contents?: ContentsSource; skipsPageNumbers?: boolean }

export interface ReaderHeaderProps {
  /** The file name. */
  title: string
  /** The pages, once they are all there (none while loading or after a load problem). */
  view?: ViewerNav | null
  settings: Settings
  update(patch: Partial<Settings>): void
}

export function ReaderHeader(p: ReaderHeaderProps): JSX.Element {
  const [menuOpen, setMenuOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const actions = useRef<HTMLDivElement>(null)
  const search = p.view?.search
  const [searchOpen, setSearchOpen] = useState(false)
  const searchInput = useRef<HTMLInputElement>(null)
  const searchButton = useRef<HTMLDivElement>(null)
  const thumbs = p.view?.thumbs
  const contents = p.view?.contents?.entries.length ? p.view.contents : undefined
  const hasPanel = !!(thumbs || contents)
  // Wanted from the start, except where the panel would cover the page; closing it lasts for this document.
  const [wanted, setThumbsOpen] = useState(() => !window.matchMedia?.(NARROW).matches)
  const thumbsOpen = wanted && hasPanel
  // Its room is kept while the document loads, so that the pages are sized once.
  const room = wanted && (hasPanel || !p.view)
  /** Opened from the keyboard (a click without a pointer): focus goes to the current thumbnail. */
  const [thumbsByKey, setThumbsByKey] = useState(false)
  const thumbsButton = useRef<HTMLDivElement>(null)
  // The pages make room for the panel (thumbnails.css), so "Fit" follows.
  useLayoutEffect(() => {
    document.body.classList.toggle('rd-thumbs-open', room)
    return () => document.body.classList.remove('rd-thumbs-open')
  }, [room])
  const closeThumbs = (): void => {
    setThumbsOpen(false)
    thumbsButton.current?.querySelector('button')?.focus()
  }
  // Cmd/Ctrl+F opens the bar (or goes back to its field) instead of Chrome's own find, here only: this is the viewer page.
  useEffect(() => {
    if (!search) return
    const onKey = (e: KeyboardEvent): void => {
      const mac = currentPlatform() === 'mac'
      if (e.key.toLowerCase() !== 'f' || !(mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) || e.altKey || e.shiftKey || e.isComposing) return
      // Not while the settings menu or a dialog is open, or the key is typed in one: the key goes on.
      if (menuOpen || shortcutsOpen || document.querySelector('[aria-modal="true"]') || (e.target instanceof Element && e.target.closest('[role="dialog"], [role="menu"]'))) return
      e.preventDefault()
      if (searchOpen) searchInput.current?.select()
      else setSearchOpen(true)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [search, searchOpen, menuOpen, shortcutsOpen])
  const closeSearch = (): void => {
    setSearchOpen(false)
    search?.close()
    searchButton.current?.querySelector('button')?.focus()
  }
  return (
    <>
      <header class="rd-header">
        <a class="os-iconbtn os-iconbtn--md os-iconbtn--plain rd-header__home" href={`/${LIBRARY_PATH}`} aria-label="Home" title="Home">
          <Icon name="home" />
        </a>
        <h1 class="rd-header__title" title={p.title}>{p.title}</h1>
        {p.view && (
          <div class="rd-header__tools">
            {hasPanel && (
              <div ref={thumbsButton} class="rd-header__thumbs">
                <IconButton icon="panel-left" label={contents ? 'Contents' : 'Thumbnails'} pressed={thumbsOpen} controls={thumbsOpen ? 'rd-thumbs' : undefined}
                  onClick={(e) => {
                    if (thumbsOpen) return closeThumbs()
                    setThumbsByKey((e as MouseEvent).detail === 0)
                    setThumbsOpen(true)
                  }}
                />
              </div>
            )}
            <PageControls nav={p.view} />
            {search && (
              <div ref={searchButton} class="rd-header__search">
                <IconButton icon="search" label="Search in file" pressed={searchOpen} onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))} />
              </div>
            )}
          </div>
        )}
        <div class="rd-header__actions" ref={actions}>
          <IconButton icon="ellipsis" label="Settings" hasPopup="dialog" expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)} />
        </div>
      </header>
      {p.view && thumbs && thumbsOpen && <Thumbnails nav={p.view} source={thumbs} onClose={closeThumbs} focusCurrent={thumbsByKey} />}
      {p.view && contents && thumbsOpen && <Contents nav={p.view} source={contents} onClose={closeThumbs} />}
      {search && searchOpen && <SearchBar nav={search} input={searchInput} onClose={closeSearch} />}
      <SettingsMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        anchor={actions.current?.querySelector('button') ?? null}
        settings={p.settings}
        update={p.update}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        skipsPageNumbers={p.view?.skipsPageNumbers}
      />
      <ShortcutsHost open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </>
  )
}

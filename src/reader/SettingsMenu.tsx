// The viewer's settings menu, a popover under the header's Settings button: theme, cursor colour, highlight, Auto-Skip,
// Auto-Play, Click to Listen, the shortcuts list and help. Every change is an update({...}) of the saved settings. The two rows
// that open a dialog focus the anchor first and close the menu, so the dialog returns focus there when it closes.
// Help is a plain link: nothing is fetched. Styles: .rd-menu in src/pdf/viewer.css.
import type { JSX } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'
import { CURSOR_COLORS, type CursorColor, type Settings } from '../shared/settings'
import { Popover, Segmented, Toggle } from '../ui-kit/components'
import { Icon, type IconName } from '../ui-kit/icons'
import type { ThemeSetting } from '../ui-kit/theme'

export const HELP_URL = 'https://github.com/mcsarathkumar/openspeech_phonon/issues'

const THEMES: { value: ThemeSetting; label: string; icon: IconName }[] = [
  { value: 'system', label: 'System', icon: 'monitor' },
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
]

const COLOR_NAMES: Record<CursorColor, string> = { blue: 'Blue', pink: 'Pink', red: 'Red', green: 'Green', orange: 'Orange' }

/** Radio group of colour chips with a roving tabindex; arrow keys move and wrap, selection follows focus. */
function CursorColors(p: { value: CursorColor; onChange(c: CursorColor): void }): JSX.Element {
  const onKeyDown = (e: KeyboardEvent, from: number): void => {
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!delta) return
    e.preventDefault()
    const next = (from + delta + CURSOR_COLORS.length) % CURSOR_COLORS.length
    const group = (e.currentTarget as HTMLElement).parentElement
    p.onChange(CURSOR_COLORS[next]!)
    group?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus()
  }
  return (
    <div class="rd-swatches" role="radiogroup" aria-label="Cursor colour">
      {CURSOR_COLORS.map((c, i) => (
        <button
          key={c}
          type="button"
          role="radio"
          class="rd-swatch"
          aria-label={COLOR_NAMES[c]}
          aria-checked={c === p.value}
          title={COLOR_NAMES[c]}
          tabIndex={c === p.value ? 0 : -1}
          onClick={() => p.onChange(c)}
          onKeyDown={(e) => onKeyDown(e, i)}
        >
          <span class="rd-swatch__chip" data-swatch={c} aria-hidden="true">Aa</span>
        </button>
      ))}
    </div>
  )
}

export interface SettingsMenuProps {
  open: boolean
  onClose(): void
  anchor: HTMLElement | null
  settings: Settings
  update(patch: Partial<Settings>): void
  onOpenSkip(): void
  onOpenShortcuts(): void
}

function ItemText(p: { label: string; description?: string; icon: IconName }): JSX.Element {
  return (
    <>
      <span class="rd-menu__text">
        <span class="rd-menu__label">{p.label}</span>
        {p.description ? <span class="rd-menu__desc">{p.description}</span> : null}
      </span>
      <Icon name={p.icon} size={18} />
    </>
  )
}

export function SettingsMenu(p: SettingsMenuProps): JSX.Element | null {
  const ref = useRef<HTMLDivElement>(null)
  // The popover focuses its first button; start on the checked theme instead, so arrow keys move from it. A layout
  // effect: it runs in the same commit, after the popover's own, so it never moves focus later from where it went since.
  useLayoutEffect(() => {
    if (p.open) ref.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus({ preventScroll: true })
  }, [p.open])
  const openDialog = (open: () => void): void => {
    p.anchor?.focus({ preventScroll: true })
    p.onClose()
    open()
  }
  const s = p.settings
  return (
    <Popover open={p.open} onClose={p.onClose} anchor={p.anchor} label="Settings" placement="bottom">
      <div class="rd-menu" ref={ref}>
        <div class="rd-menu__theme">
          <span aria-hidden="true">Theme</span>
          <Segmented label="Theme" value={s.theme} options={THEMES} onChange={(theme) => p.update({ theme })} />
        </div>
        <div class="rd-menu__cursor">
          <span aria-hidden="true">Cursor colour</span>
          <CursorColors value={s.cursorColor} onChange={(cursorColor) => p.update({ cursorColor })} />
        </div>
        <Toggle label="Highlight Sentence" description="Band on the sentence; the current word is an estimate" checked={s.highlight} onChange={(highlight) => p.update({ highlight })} />
        <hr class="rd-menu__sep" />
        <button type="button" class="rd-menu__item" aria-haspopup="dialog" onClick={() => openDialog(p.onOpenSkip)}>
          <ItemText label="Auto-Skip Content" description="Headers, footers, citations and more" icon="list-x" />
        </button>
        <Toggle label="Auto-Play Audio" description="Start reading when the file opens" checked={s.autoPlay} onChange={(autoPlay) => p.update({ autoPlay })} />
        <Toggle label="Click to Listen" description="Click a sentence to start there" checked={s.clickToListen} onChange={(clickToListen) => p.update({ clickToListen })} />
        <hr class="rd-menu__sep" />
        <button type="button" class="rd-menu__item" aria-haspopup="dialog" onClick={() => openDialog(p.onOpenShortcuts)}>
          <ItemText label="Keyboard Shortcuts" icon="keyboard" />
        </button>
        <a class="rd-menu__item" href={HELP_URL} target="_blank" rel="noopener noreferrer">
          <ItemText label="Help and feedback" icon="circle-help" />
        </a>
      </div>
    </Popover>
  )
}

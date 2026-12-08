// The viewer's settings menu: its rows, in order, and what each one does. Every change is an update({...}).
import { render } from 'preact'
import { useState } from 'preact/hooks'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HELP_URL, SettingsMenu } from '../../../../src/reader/header/SettingsMenu'
import { DEFAULT_SETTINGS, type Settings } from '../../../../src/shared/settings'

let root: HTMLElement
let anchor: HTMLButtonElement
beforeEach(() => {
  document.body.innerHTML = '<button id="anchor">Settings</button><div id="root"></div>'
  root = document.getElementById('root')!
  anchor = document.getElementById('anchor') as HTMLButtonElement
})
afterEach(() => act(() => render(null, root)))

type Props = Parameters<typeof SettingsMenu>[0]
function mount(p: Partial<Props> = {}) {
  const props: Props = {
    open: true, onClose: vi.fn(), anchor, settings: DEFAULT_SETTINGS, update: vi.fn(), onOpenShortcuts: vi.fn(), ...p,
  }
  act(() => render(<SettingsMenu {...props} />, root))
  return props
}
const menu = () => root.querySelector<HTMLElement>('[role="dialog"]')!
const control = (title: string) =>
  [...menu().querySelectorAll<HTMLElement>('button, a')].find((e) => e.textContent!.startsWith(title))!
const radio = (name: string) => [...menu().querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === name)!

describe('SettingsMenu', () => {
  it('renders nothing while closed', () => {
    mount({ open: false })
    expect(root.querySelector('[role="dialog"]')).toBeNull()
  })

  it('is a popover labelled "Settings" with the rows in order, and their names', () => {
    mount()
    expect(menu().getAttribute('aria-label')).toBe('Settings')
    expect([...menu().querySelectorAll('[role="radiogroup"]')].map((g) => g.getAttribute('aria-label'))).toEqual(['Theme', 'Colour theme'])
    const rows = [...menu().querySelectorAll('[role="radio"], [role="switch"], button.rd-menu__item, a, hr')].map((e) =>
      e.tagName === 'HR' ? '---' : [...e.querySelectorAll('.os-toggle__label, .os-toggle__desc, .rd-menu__label, .rd-menu__desc')].map((x) => x.textContent).join(' | ') || e.getAttribute('aria-label') || e.textContent)
    expect(rows).toEqual([
      'System', 'Light', 'Dark',
      'Blue', 'Pink', 'Red', 'Green', 'Orange',
      'Highlight Sentence | Band on the sentence; the current word is an estimate',
      '---',
      'Auto-Play Audio | Start reading when the file opens',
      'Click to Listen | Click a sentence to start there',
      '---',
      'Keyboard Shortcuts',
      'Help and feedback',
    ])
  })

  it.each([
    ['Highlight Sentence', 'highlight'],
    ['Auto-Play Audio', 'autoPlay'],
    ['Click to Listen', 'clickToListen'],
  ] as const)('%s is a switch showing and updating %s', (title, key) => {
    for (const value of [true, false]) {
      const p = mount({ settings: { ...DEFAULT_SETTINGS, [key]: value } as Settings })
      const sw = control(title)
      expect(sw.getAttribute('role')).toBe('switch')
      expect(sw.getAttribute('aria-checked')).toBe(String(value))
      act(() => sw.click())
      expect(p.update).toHaveBeenCalledExactlyOnceWith({ [key]: !value })
    }
  })

  it('offers to skip page numbers and headers only for a file that has them (a PDF)', () => {
    mount()
    expect(control('Skip page numbers')).toBeUndefined()
    const p = mount({ skipsPageNumbers: true })
    const sw = control('Skip page numbers')
    expect(sw.getAttribute('aria-checked')).toBe('true')
    act(() => sw.click())
    expect(p.update).toHaveBeenCalledExactlyOnceWith({ skipPageNumbers: false })
  })

  it('the theme radios update theme', () => {
    const p = mount()
    expect(radio('System').getAttribute('aria-checked')).toBe('true')
    act(() => radio('Dark').click())
    expect(p.update).toHaveBeenLastCalledWith({ theme: 'dark' })
    act(() => radio('Light').click())
    expect(p.update).toHaveBeenLastCalledWith({ theme: 'light' })
  })

  it('opens with focus on the checked theme radio', () => {
    mount({ settings: { ...DEFAULT_SETTINGS, theme: 'dark' } })
    expect(document.activeElement).toBe(radio('Dark'))
  })

  const colours = () => [...menu().querySelectorAll<HTMLButtonElement>('[role="radiogroup"][aria-label="Colour theme"] [role="radio"]')]
  const colour = (name: string) => colours().find((b) => b.getAttribute('aria-label') === name)!
  const press = (el: Element, key: string) => {
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    act(() => { el.dispatchEvent(e) })
    return e
  }

  it('Colour theme: five "Aa" chips named by colour, each on its own swatch; the checked one follows the setting', () => {
    mount()
    expect(colours().map((b) => b.getAttribute('aria-label'))).toEqual(['Blue', 'Pink', 'Red', 'Green', 'Orange'])
    expect(colours().map((b) => b.textContent)).toEqual(['Aa', 'Aa', 'Aa', 'Aa', 'Aa'])
    expect(colours().map((b) => b.querySelector('[data-swatch]')!.getAttribute('data-swatch'))).toEqual(['blue', 'pink', 'red', 'green', 'orange'])
    for (const [cursorColor, name] of [['blue', 'Blue'], ['green', 'Green']] as const) {
      mount({ settings: { ...DEFAULT_SETTINGS, cursorColor } })
      expect(colours().filter((b) => b.getAttribute('aria-checked') === 'true')).toEqual([colour(name)])
      expect(colours().filter((b) => b.tabIndex === 0)).toEqual([colour(name)]) // one tab stop
    }
  })

  it('choosing a colour updates cursorColor', () => {
    const p = mount()
    act(() => colour('Pink').click())
    expect(p.update).toHaveBeenCalledExactlyOnceWith({ cursorColor: 'pink' })
  })

  it.each([
    ['orange', 'ArrowRight', 'blue'], ['orange', 'ArrowDown', 'blue'], ['blue', 'ArrowLeft', 'orange'],
    ['blue', 'ArrowUp', 'orange'], ['pink', 'ArrowRight', 'red'],
  ] as const)('from %s, %s moves to %s, saves and focuses it', (from, key, to) => {
    const p = mount({ settings: { ...DEFAULT_SETTINGS, cursorColor: from } })
    const name = (c: string) => c[0]!.toUpperCase() + c.slice(1)
    const e = press(colour(name(from)), key)
    expect(e.defaultPrevented).toBe(true)
    expect(p.update).toHaveBeenCalledExactlyOnceWith({ cursorColor: to })
    expect(document.activeElement).toBe(colour(name(to)))
  })

  for (const [title, opener] of [['Keyboard Shortcuts', 'onOpenShortcuts']] as const) {
    it(`${title} focuses the anchor (where the dialog returns focus), closes the menu and calls ${opener}`, () => {
      const p = mount()
      let focused: Element | null = null
      vi.mocked(p[opener]).mockImplementation(() => void (focused = document.activeElement))
      act(() => control(title).click())
      expect(p.onClose).toHaveBeenCalledOnce()
      expect(p[opener]).toHaveBeenCalledOnce()
      expect(focused).toBe(anchor)
      expect(p.update).not.toHaveBeenCalled()
    })
  }

  it('Help and feedback is a plain link to HELP_URL in a new tab', () => {
    mount()
    const a = control('Help and feedback') as HTMLAnchorElement
    expect(a.tagName).toBe('A')
    expect(HELP_URL).toBe('https://github.com/mcsarathkumar/openspeech_phonon/issues')
    expect(a.getAttribute('href')).toBe(HELP_URL)
    expect(a.getAttribute('target')).toBe('_blank')
    expect(a.getAttribute('rel')).toContain('noopener')
    expect(a.getAttribute('rel')).toContain('noreferrer')
  })

  it('Escape closes and returns focus to the anchor', async () => {
    const Host = () => {
      const [open, setOpen] = useState(true)
      return <SettingsMenu open={open} onClose={() => setOpen(false)} anchor={anchor} settings={DEFAULT_SETTINGS} update={() => {}} onOpenShortcuts={() => {}} />
    }
    await act(async () => { render(<Host />, root) })
    expect(menu().contains(document.activeElement)).toBe(true)
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(root.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(anchor)
  })
})

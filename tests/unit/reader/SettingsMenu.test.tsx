// The viewer's settings menu: its rows, in order, and what each one does. Every change is an update({...}).
import { render } from 'preact'
import { useState } from 'preact/hooks'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HELP_URL, SettingsMenu } from '../../../src/reader/SettingsMenu'
import { DEFAULT_SETTINGS, type Settings } from '../../../src/shared/settings'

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
    open: true, onClose: vi.fn(), anchor, settings: DEFAULT_SETTINGS, update: vi.fn(), onOpenSkip: vi.fn(), onOpenShortcuts: vi.fn(), ...p,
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
    expect(menu().querySelector('[role="radiogroup"]')!.getAttribute('aria-label')).toBe('Theme')
    const rows = [...menu().querySelectorAll('[role="radio"], [role="switch"], button.rd-menu__item, a, hr')].map((e) =>
      e.tagName === 'HR' ? '---' : [...e.querySelectorAll('.os-toggle__label, .os-toggle__desc, .rd-menu__label, .rd-menu__desc')].map((x) => x.textContent).join(' | ') || e.textContent)
    expect(rows).toEqual([
      'System', 'Light', 'Dark',
      'Highlight Sentence | Band on the sentence being read',
      '---',
      'Auto-Skip Content | Headers, footers, citations and more',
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

  for (const [title, opener] of [['Auto-Skip Content', 'onOpenSkip'], ['Keyboard Shortcuts', 'onOpenShortcuts']] as const) {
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
      return <SettingsMenu open={open} onClose={() => setOpen(false)} anchor={anchor} settings={DEFAULT_SETTINGS} update={() => {}} onOpenSkip={() => {}} onOpenShortcuts={() => {}} />
    }
    await act(async () => { render(<Host />, root) })
    expect(menu().contains(document.activeElement)).toBe(true)
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(root.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(anchor)
  })
})

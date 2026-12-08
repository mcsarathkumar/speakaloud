import { render } from 'preact'
import { act } from 'preact/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ShortcutsDialog } from '../../../../src/reader/header/ShortcutsDialog'

let root: HTMLElement
beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>'
  root = document.getElementById('root')!
})
const mount = (p: Partial<Parameters<typeof ShortcutsDialog>[0]> = {}) =>
  act(() => { render(<ShortcutsDialog open onClose={() => {}} togglePlayShortcut="Alt+A" mac={false} {...p} />, root) })
const rows = () => [...root.querySelectorAll('.rd-shortcuts__row')].map((r) => [r.querySelector('.rd-shortcuts__label')!.textContent, r.querySelector('.rd-shortcuts__keys')!.textContent])

describe('ShortcutsDialog', () => {
  it('renders nothing when closed', () => {
    mount({ open: false })
    expect(root.querySelector('[role="dialog"]')).toBeNull()
  })
  it('is titled and lists the seven rows in order', () => {
    mount()
    const d = root.querySelector('[role="dialog"]')!
    expect(d.getAttribute('aria-modal')).toBe('true')
    expect(d.textContent).toContain('Keyboard shortcuts')
    expect(rows()).toEqual([
      ['Play or pause', 'Space or Alt+A'],
      ['Slower by 0.05×', 'Alt+S'],
      ['Faster by 0.05×', 'Alt+D'],
      ['Previous sentence', 'Alt+W'],
      ['Next sentence', 'Alt+E'],
      ['Previous paragraph', 'Alt+Shift+W'],
      ['Next paragraph', 'Alt+Shift+E'],
    ])
  })
  it('shows Alt as ⌥ on a Mac', () => {
    mount({ mac: true, togglePlayShortcut: 'Alt+A' })
    expect(rows().map((r) => r[1])).toContain('⌥S')
    expect(rows()[0]![1]).toBe('Space or ⌥A')
  })
  it('says "not set" when the toggle shortcut is empty', () => {
    mount({ togglePlayShortcut: '' })
    expect(rows()[0]![1]).toBe('Space or not set')
  })
  it('names where shortcuts are changed, as text and not a link', () => {
    mount()
    expect(root.textContent).toContain('chrome://extensions/shortcuts')
    expect(root.querySelector('a')).toBeNull()
  })
  it('closes with the X button', () => {
    const onClose = vi.fn()
    mount({ onClose })
    act(() => (root.querySelector('button[aria-label="Close"]') as HTMLButtonElement).click())
    expect(onClose).toHaveBeenCalled()
  })
})

describe('ShortcutsHost', () => {
  const open = async () => {
    const { ShortcutsHost } = await import('../../../../src/reader/header/ReaderHeader')
    act(() => { render(<ShortcutsHost open onClose={() => {}} />, root) })
    await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    return rows()[0]![1]
  }
  const stubCommands = (c: unknown) => { (globalThis as unknown as { chrome: unknown }).chrome = { commands: c } }
  it('shows Alt+A when chrome.commands is missing', async () => {
    stubCommands(undefined)
    expect(await open()).toBe('Space or Alt+A')
  })
  it('shows the shortcut the user set in chrome://extensions/shortcuts', async () => {
    stubCommands({ getAll: async () => [{ name: 'toggle-play', shortcut: 'Ctrl+Shift+P' }] })
    expect(await open()).toBe('Space or Ctrl+Shift+P')
  })
  it('shows "not set" when the user cleared it', async () => {
    stubCommands({ getAll: async () => [{ name: 'toggle-play', shortcut: '' }] })
    expect(await open()).toBe('Space or not set')
  })
  it('keeps Alt+A when getAll fails', async () => {
    stubCommands({ getAll: async () => { throw new Error('nope') } })
    expect(await open()).toBe('Space or Alt+A')
  })
})

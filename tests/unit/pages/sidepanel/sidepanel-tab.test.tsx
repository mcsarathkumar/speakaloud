// The side panel's tab: which one it targets, and the actions on it (read, read selection, PDF, settings).
import { act } from 'preact/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { button, commands, h, main, mount, root, settle, setupSidePanel, st } from '../../../support/side-panel'

setupSidePanel()

type Fire = { dispatch(...a: unknown[]): void }
const fire = async (event: unknown, ...args: unknown[]) => {
  act(() => (event as Fire).dispatch(...args))
  await settle()
}
const byText = (text: string) => [...root().querySelectorAll('button')].find((b) => b.textContent === text)
const origin = location.origin

describe('the panel tab', () => {
  it('is the active tab of the panel window; Play and Read selection target it', async () => {
    await mount()
    expect(chrome.tabs.query).toHaveBeenCalledWith({ active: true, currentWindow: true })
    act(() => main().click())
    act(() => byText('Read selection')!.click())
    expect(commands()).toEqual([
      { type: 'tab/read', tabId: 5, mode: 'page' }, { type: 'tab/read', tabId: 5, mode: 'selection' },
    ])
  })

  it('follows tab activation', async () => {
    await mount()
    h.tab = { id: 8 }
    await fire(chrome.tabs.onActivated, { tabId: 8, windowId: 1 })
    act(() => main().click())
    expect(commands()).toEqual([{ type: 'tab/read', tabId: 8, mode: 'page' }])
  })

  it('?tabId= wins and activation is ignored', async () => {
    history.replaceState(null, '', '/?tabId=12')
    await mount()
    expect(chrome.tabs.get).toHaveBeenCalledWith(12)
    h.tab = { id: 8 }
    await fire(chrome.tabs.onActivated, { tabId: 8, windowId: 1 })
    act(() => main().click())
    expect(commands()).toEqual([{ type: 'tab/read', tabId: 12, mode: 'page' }])
  })

  it('without a tab, Play and Read selection are disabled', async () => {
    chrome.tabs.query = vi.fn(async () => []) as unknown as typeof chrome.tabs.query
    await mount()
    expect(main().disabled).toBe(true)
    expect(byText('Read selection')!.disabled).toBe(true)
  })

  it('a PDF tab shows "Read this PDF"; the permission is asked inside the click, then tab/open-pdf', async () => {
    h.tab = { id: 5, url: 'https://example.com/paper.pdf' }
    const contains = vi.fn(async () => false)
    ;(chrome.permissions as unknown as { contains: unknown }).contains = contains
    await mount()
    act(() => byText('Read this PDF')!.click())
    expect(contains).toHaveBeenCalledWith({ origins: ['https://example.com/*'] }) // in the click itself
    await settle()
    expect(chrome.permissions.request).toHaveBeenCalledWith({ origins: ['https://example.com/*'] })
    expect(commands()).toEqual([{ type: 'tab/open-pdf', tabId: 5 }])
  })

  it('a denied permission is explained, and the note goes with the tab', async () => {
    h.tab = { id: 5, url: 'file:///tmp/a.pdf' }
    ;(chrome.permissions as unknown as { contains: unknown }).contains = vi.fn(async () => false)
    ;(chrome.permissions as unknown as { request: unknown }).request = vi.fn(async () => false)
    await mount()
    act(() => byText('Read this PDF')!.click())
    await settle()
    expect(root().textContent).toContain('Without access to local files the PDF cannot be read.')
    expect(commands()).toEqual([])
    h.tab = { id: 6 }
    await fire(chrome.tabs.onActivated, { tabId: 6, windowId: 1 })
    expect(root().textContent).not.toContain('Without access')
  })

  it('another web page offers "Open current tab in PDF reader"; navigating and the toolbar button refresh it', async () => {
    await mount()
    expect(byText('Open current tab in PDF reader')).toBeUndefined() // no URL visible yet
    h.tab = { id: 5, url: 'https://example.com/view?id=1' }
    await fire(chrome.action.onClicked, { id: 5 }) // activeTab granted: the URL is visible now
    expect(byText('Open current tab in PDF reader')).toBeDefined()
    h.tab = { id: 5, url: 'https://example.com/b.pdf' }
    await fire(chrome.tabs.onUpdated, 5, { url: h.tab.url }, h.tab)
    expect(byText('Read this PDF')).toBeDefined()
    h.tab = { id: 5, url: 'chrome://newtab/' }
    await fire(chrome.tabs.onUpdated, 99, { status: 'complete' }, {}) // another tab: no refresh
    expect(byText('Read this PDF')).toBeDefined()
  })

  it('our PDF viewer tab: points at its own controls and offers no Read selection', async () => {
    h.tab = { id: 5, url: `${origin}/src/pages/pdf/viewer.html?src=x` }
    h.snapshot = { state: st('playing', 0), items: [], sourceTabId: 5 }
    await mount()
    expect(root().textContent).toContain('Use the controls in the reader tab.')
    expect(byText('Read selection')).toBeUndefined()
    expect(main().getAttribute('aria-label')).toBe('Pause')
  })

  it('"Settings" opens the options page', async () => {
    await mount()
    act(() => button('Settings').click())
    expect(chrome.runtime.openOptionsPage).toHaveBeenCalledOnce()
  })
})

// The side panel's "Settings for <host>" section and the "Show on every site" switch.
import { act } from 'preact/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { loadAllSites, loadSite, saveAllSites, saveSite } from '../../../../src/shared/site-settings'
import { h, mount as mountPanel, root, settle, setupSidePanel } from '../../../support/side-panel'

setupSidePanel()

const ORIGIN = 'https://example.com'
const section = () => root().querySelector<HTMLElement>('.panel-site')!
const summary = () => section().querySelector('summary')!.textContent
const toggle = (label: string) =>
  [...section().querySelectorAll<HTMLButtonElement>('[role="switch"]')]
    .find((b) => b.querySelector('.os-toggle__label')!.textContent === label)
const checked = (label: string) => toggle(label)?.getAttribute('aria-checked')
const click = async (label: string) => {
  act(() => toggle(label)!.click())
  await settle()
}
const perms = () => chrome.permissions as unknown as {
  contains: ReturnType<typeof vi.fn>; request: ReturnType<typeof vi.fn>
  onRemoved: { dispatch(p: object): void }
}
/** The site's switches load once the tab's URL is known: one more round than the panel's mount. */
const mount = async () => {
  await mountPanel()
  await settle()
}
const SITE = ['Side player', 'Listening bar', 'Paragraph play']
const EVERY = 'Show on every site'

describe('settings for this site', () => {
  it('names the host and has the three switches on, and "Show on every site" off', async () => {
    h.tab = { id: 5, url: 'https://example.com:8443/a?b=1' }
    perms().contains = vi.fn(async () => false)
    await mount()
    expect(summary()).toBe('Settings for example.com:8443')
    expect(SITE.map(checked)).toEqual(['true', 'true', 'true'])
    expect(checked(EVERY)).toBe('false')
  })

  it('a switch saves for this origin only', async () => {
    h.tab = { id: 5, url: `${ORIGIN}/a` }
    await mount()
    await click('Listening bar')
    expect(checked('Listening bar')).toBe('false')
    expect(await loadSite(ORIGIN)).toEqual({ sidePlayer: true, listeningBar: false, paragraphPlay: true })
    await click('Side player')
    await click('Paragraph play')
    expect(await loadSite(ORIGIN)).toEqual({ sidePlayer: false, listeningBar: false, paragraphPlay: false })
    expect(await loadSite('https://other.test')).toEqual({ sidePlayer: true, listeningBar: true, paragraphPlay: true })
  })

  it('shows what is stored and follows changes and the tab', async () => {
    await saveSite(ORIGIN, { sidePlayer: false })
    h.tab = { id: 5, url: `${ORIGIN}/a` }
    await mount()
    expect(checked('Side player')).toBe('false')
    await act(async () => void (await saveSite(ORIGIN, { paragraphPlay: false })))
    expect(checked('Paragraph play')).toBe('false')
    h.tab = { id: 6, url: 'https://other.test/' }
    act(() => (chrome.tabs.onActivated as unknown as { dispatch(i: object): void }).dispatch({ tabId: 6 }))
    await settle()
    await settle()
    expect(summary()).toBe('Settings for other.test')
    expect(SITE.map(checked)).toEqual(['true', 'true', 'true'])
  })

  it.each([undefined, 'chrome://newtab/', 'file:///tmp/a.html'])('has no per-site switches for %s', async (url) => {
    h.tab = { id: 5, url }
    await mount()
    expect(summary()).toBe('Page settings')
    expect(SITE.map(checked)).toEqual([undefined, undefined, undefined])
    expect(toggle(EVERY)).toBeDefined()
  })
})

describe('show on every site', () => {
  it('asks for <all_urls> inside the click and turns on when granted', async () => {
    let granted = false
    perms().contains = vi.fn(async () => granted)
    perms().request = vi.fn(async () => (granted = true))
    await mount()
    act(() => toggle(EVERY)!.click())
    expect(perms().request).toHaveBeenCalledWith({ origins: ['<all_urls>'] }) // in the click itself
    await settle()
    expect(await loadAllSites()).toBe(true)
    expect(checked(EVERY)).toBe('true')
  })

  it.each([
    ['denied', vi.fn(async () => false)],
    ['failing', vi.fn(async () => { throw new Error('no gesture') })],
  ])('stays off when the request is %s', async (_name, request) => {
    perms().contains = vi.fn(async () => false)
    perms().request = request
    await mount()
    await click(EVERY)
    expect(await chrome.storage.local.get('allSites')).toEqual({}) // nothing saved
    expect(checked(EVERY)).toBe('false')
  })

  it('turning it off keeps the permission', async () => {
    await saveAllSites(true)
    const remove = vi.fn()
    ;(chrome.permissions as unknown as { remove: unknown }).remove = remove
    await mount()
    expect(checked(EVERY)).toBe('true')
    await click(EVERY)
    expect(await loadAllSites()).toBe(false)
    expect(checked(EVERY)).toBe('false')
    expect(perms().request).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
  })

  it('shows off once the permission is taken away', async () => {
    await saveAllSites(true)
    await mount()
    perms().contains = vi.fn(async () => false)
    act(() => perms().onRemoved.dispatch({ origins: ['<all_urls>'] }))
    await settle()
    expect(checked(EVERY)).toBe('false')
  })
})

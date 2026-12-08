// The toolbar button: it opens the side panel for the tab (inside the user gesture) and shows the on-page layer.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeEvent, installChromeFake } from '../../support/chrome-fake'
import { CONTENT_SCRIPT, showOnTab } from '../../../src/background/tabs'

const fake = installChromeFake()
let calls: string[]
let open: ReturnType<typeof vi.fn<(...args: unknown[]) => unknown>>
let executeScript: ReturnType<typeof vi.fn<(...args: unknown[]) => unknown>>
let sendMessage: ReturnType<typeof vi.fn<(...args: unknown[]) => unknown>>

type Hook = { onActionClicked(tab?: { id?: number; url?: string }): void }
type Click = { dispatch(tab: { id?: number; url?: string }): void }

beforeEach(async () => {
  fake.reset()
  calls = []
  open = vi.fn(async () => void calls.push('opened'))
  executeScript = vi.fn(async () => {
    calls.push('inject')
    return []
  })
  sendMessage = vi.fn(async () => void calls.push('send'))
  const c = globalThis.chrome as unknown as Record<string, Record<string, unknown>>
  c.sidePanel!.open = (o: object) => {
    calls.push('open')
    return open(o)
  }
  c.scripting!.executeScript = executeScript
  c.tabs!.sendMessage = sendMessage
  c.runtime = {
    onMessage: { addListener: () => {} },
    onInstalled: new FakeEvent(),
    onStartup: new FakeEvent(),
    onConnect: new FakeEvent(),
    sendMessage: async () => undefined,
    getContexts: async () => [],
    getURL: (p: string) => `chrome-extension://ext/${p}`,
  }
  vi.resetModules()
  await import('../../../src/background/index')
})

const click = (tab: { id?: number; url?: string }) => (chrome.action.onClicked as unknown as Click).dispatch(tab)
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)) }

describe('chrome.action.onClicked', () => {
  it('opens the side panel for the tab synchronously (inside the gesture), then shows the layer on the tab', async () => {
    click({ id: 7, url: 'https://example.com/a' })
    expect(calls[0]).toBe('open') // before any await
    expect(open).toHaveBeenCalledWith({ tabId: 7 })
    await flush()
    expect(executeScript).toHaveBeenCalledWith({ target: { tabId: 7 }, files: [CONTENT_SCRIPT] })
    expect(sendMessage).toHaveBeenCalledWith(7, { type: 'content/show' })
  })

  it('injects nothing into our own PDF viewer tab', async () => {
    click({ id: 3, url: 'chrome-extension://ext/src/pages/pdf/viewer.html?src=x' })
    await flush()
    expect(open).toHaveBeenCalledWith({ tabId: 3 })
    expect(executeScript).not.toHaveBeenCalled()
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it.each(['https://example.com/paper.pdf', 'https://example.com/Paper.PDF?dl=1#page=2', 'file:///tmp/a.pdf'])(
    "injects nothing into Chrome's own PDF viewer (%s): only the side panel opens", async (url) => {
      click({ id: 5, url })
      await flush()
      expect(open).toHaveBeenCalledWith({ tabId: 5 })
      expect(executeScript).not.toHaveBeenCalled()
      expect(sendMessage).not.toHaveBeenCalled()
    })

  it('survives a rejected open, an uninjectable tab and a tab without an id', async () => {
    open.mockImplementation(async () => { throw new Error('no gesture') })
    executeScript.mockImplementation(async () => { throw new Error('Cannot access a chrome:// URL') })
    click({ id: 9 })
    click({})
    await flush()
    expect(open).toHaveBeenCalledTimes(1)
    expect(sendMessage).not.toHaveBeenCalled()
  })

  it('is the same handler the e2e hook calls', async () => {
    ;(globalThis as unknown as { __speakaloud: Hook }).__speakaloud.onActionClicked({ id: 4, url: 'https://x.test/' })
    await flush()
    expect(open).toHaveBeenCalledWith({ tabId: 4 })
    expect(sendMessage).toHaveBeenCalledWith(4, { type: 'content/show' })
  })
})

describe('showOnTab', () => {
  it('never rejects, whether injecting or sending fails', async () => {
    sendMessage.mockImplementation(async () => { throw new Error('Receiving end does not exist.') })
    await expect(showOnTab(1)).resolves.toBeUndefined()
    executeScript.mockImplementation(async () => { throw new Error('no') })
    await expect(showOnTab(1)).resolves.toBeUndefined()
  })
})

describe('all-sites mode', () => {
  it('the worker syncs the registration on install', async () => {
    const c = globalThis.chrome
    await c.permissions.request({ origins: ['<all_urls>'] })
    await c.storage.local.set({ allSites: true })
    ;(c.runtime.onInstalled as unknown as { dispatch(d: object): void }).dispatch({ reason: 'update' })
    await flush()
    expect((await c.scripting.getRegisteredContentScripts()).map((s) => s.id)).toEqual(['speakaloud-all'])
  })
})

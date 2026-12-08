// Worker: keyboard commands (chrome.commands) and context menus (chrome.contextMenus).
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeEvent, installChromeFake } from '../../support/chrome-fake'
import type { SentenceItem } from '../../../src/shared/types'

type Listener = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown
type Msg = { type: string; [k: string]: unknown }
interface Hook {
  onCommand(command: string): Promise<void>
  onContextMenuClicked(info: { menuItemId: string | number }, tab?: { id?: number }): Promise<void>
}

const fake = installChromeFake()
let sent: Msg[]
let tabSent: { tabId: number; msg: Msg }[]
let offscreenOpen: boolean
let docStatus: string
let docTotal: number
let createDocument: ReturnType<typeof vi.fn>
let onInstalled: FakeEvent<(d: { reason: string }) => unknown>
let activeTabs: { id?: number }[]
let query: ReturnType<typeof vi.fn>
/** What the content script answers per mode. */
let replies: Record<'page' | 'selection', unknown>

const items: SentenceItem[] = [
  { id: 0, text: 'One.', paragraph: 0 },
  { id: 1, text: 'Two.', paragraph: 0 },
]
const selectionItems: SentenceItem[] = [{ id: 0, text: 'Picked.', paragraph: 0 }]
const NO_SELECTION = { items: [], error: { kind: 'no-text', message: 'Select some text first.' } }

beforeEach(async () => {
  fake.reset()
  sent = []
  tabSent = []
  offscreenOpen = false
  docStatus = 'playing'
  docTotal = 2
  activeTabs = [{ id: 7 }]
  replies = { page: { items }, selection: NO_SELECTION }
  createDocument = vi.fn(async () => {
    offscreenOpen = true
  })
  onInstalled = new FakeEvent()
  const c = globalThis.chrome as unknown as Record<string, unknown>
  c.runtime = {
    onMessage: { addListener: (_l: Listener) => {} },
    onInstalled,
    onStartup: new FakeEvent(),
    onConnect: new FakeEvent(),
    sendMessage: vi.fn(async (m: Msg) => {
      sent.push(m)
      if (!offscreenOpen) throw new Error('Could not establish connection. Receiving end does not exist.')
      return m.type === 'cmd/get-snapshot'
        ? { state: { status: docStatus, index: 1, total: docTotal, voice: 'v', speed: 1 }, items, sourceTabId: 7 }
        : undefined
    }),
    getContexts: vi.fn(async () => (offscreenOpen ? [{ contextType: 'OFFSCREEN_DOCUMENT' }] : [])),
    getURL: (p: string) => `chrome-extension://ext/${p}`,
  }
  c.offscreen = { createDocument }
  const tabs = chrome.tabs as unknown as Record<string, unknown>
  query = vi.fn(async () => activeTabs)
  tabs.query = query
  tabs.sendMessage = vi.fn(async (tabId: number, msg: Msg) => {
    tabSent.push({ tabId, msg })
    return msg.type === 'content/extract' ? replies[msg.mode as 'page' | 'selection'] : undefined
  })
  vi.resetModules()
  await import('../../../src/background/index')
})

const hook = () => (globalThis as unknown as { __openspeech: Hook }).__openspeech
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)) }
const extracts = () => tabSent.filter((t) => t.msg.type === 'content/extract').map((t) => [t.tabId, t.msg.mode])
const commands = () => sent.filter((m) => m.type !== 'cmd/get-snapshot' && m.type !== 'cmd/configure')
const menus = () => chrome.contextMenus as unknown as { items: Record<string, unknown>[]; calls: string[] }
/** A paused read whose document Chrome has since closed: only the stored snapshot is left. */
const storePausedSnapshot = () =>
  chrome.storage.session.set({ snapshot: { items, index: 1, sourceTabId: 7 } })

describe('listeners', () => {
  it('registers the command and context-menu click listeners', () => {
    expect((chrome.commands.onCommand as unknown as FakeEvent<never>).listeners).toHaveLength(1)
    expect((chrome.contextMenus.onClicked as unknown as FakeEvent<never>).listeners).toHaveLength(1)
  })

  it('the chrome.commands listener runs the same handler as the hook', async () => {
    ;(chrome.commands.onCommand as unknown as FakeEvent<(c: string) => void>).dispatch('toggle-play')
    await flush()
    expect(extracts()).toEqual([[7, 'selection'], [7, 'page']])
  })
})

describe('context menus', () => {
  it('are created on install with removeAll first, with the right ids, titles and contexts', async () => {
    onInstalled.dispatch({ reason: 'install' })
    await flush()
    expect(menus().calls).toEqual(['removeAll', 'create:read-selection', 'create:read-page', 'create:open-reader'])
    expect(menus().items).toEqual([
      expect.objectContaining({ id: 'read-selection', title: 'Read selection aloud', contexts: ['selection'] }),
      expect.objectContaining({ id: 'read-page', title: 'Read this page aloud', contexts: ['page'] }),
      expect.objectContaining({ id: 'open-reader', title: 'Open reader', contexts: ['action'] }),
    ])
  })

  it('an update or reload does not throw on duplicate ids', async () => {
    onInstalled.dispatch({ reason: 'install' })
    await flush()
    onInstalled.dispatch({ reason: 'update' })
    await flush()
    expect(menus().items).toHaveLength(3)
  })

  it('"Read selection aloud" reads the selection of the clicked tab', async () => {
    replies.selection = { items: selectionItems }
    await hook().onContextMenuClicked({ menuItemId: 'read-selection' }, { id: 9 })
    await flush()
    expect(extracts()).toEqual([[9, 'selection']])
    expect(commands()).toEqual([{ type: 'cmd/read', items: selectionItems, sourceTabId: 9 }])
  })

  it('"Read this page aloud" reads the clicked tab\'s page', async () => {
    await hook().onContextMenuClicked({ menuItemId: 'read-page' }, { id: 9 })
    await flush()
    expect(extracts()).toEqual([[9, 'page']])
    expect(commands()).toEqual([{ type: 'cmd/read', items, sourceTabId: 9 }])
  })

  it('does nothing without a tab id, with a negative tab id or for an unknown item', async () => {
    await hook().onContextMenuClicked({ menuItemId: 'read-page' }, undefined)
    await hook().onContextMenuClicked({ menuItemId: 'read-page' }, {})
    await hook().onContextMenuClicked({ menuItemId: 'read-page' }, { id: -1 })
    await hook().onContextMenuClicked({ menuItemId: 'other' }, { id: 9 })
    await flush()
    expect(tabSent).toEqual([])
    expect(sent).toEqual([])
    expect(createDocument).not.toHaveBeenCalled()
  })

  it('the chrome.contextMenus listener runs the same handler', async () => {
    ;(chrome.contextMenus.onClicked as unknown as FakeEvent<(i: object, t: object) => void>).dispatch(
      { menuItemId: 'read-page' },
      { id: 4 },
    )
    await flush()
    expect(extracts()).toEqual([[4, 'page']])
  })
})

describe('toggle-play', () => {
  it('idle: reads the selection of the active tab of the last focused window', async () => {
    replies.selection = { items: selectionItems }
    await hook().onCommand('toggle-play')
    await flush()
    expect(query).toHaveBeenCalledWith({ active: true, lastFocusedWindow: true })
    expect(extracts()).toEqual([[7, 'selection']])
    expect(commands()).toEqual([{ type: 'cmd/read', items: selectionItems, sourceTabId: 7 }])
  })

  it('idle with nothing selected: falls back to the page', async () => {
    await hook().onCommand('toggle-play')
    await flush()
    expect(extracts()).toEqual([[7, 'selection'], [7, 'page']])
    expect(commands()).toEqual([{ type: 'cmd/read', items, sourceTabId: 7 }])
  })

  it('idle on a page with no text either: broadcasts the page error, reads nothing', async () => {
    replies.page = { items: [], error: { kind: 'no-text', message: 'Nothing to read on this page.' } }
    await hook().onCommand('toggle-play')
    await flush()
    expect(sent).toEqual([
      expect.objectContaining({
        type: 'evt/state',
        state: expect.objectContaining({ status: 'error', error: { kind: 'no-text', message: 'Nothing to read on this page.' } }),
        sourceTabId: 7,
      }),
    ])
    expect(createDocument).not.toHaveBeenCalled()
  })

  it('idle with no active tab: does nothing', async () => {
    activeTabs = []
    await hook().onCommand('toggle-play')
    activeTabs = [{}]
    await hook().onCommand('toggle-play')
    await flush()
    expect(tabSent).toEqual([])
    expect(sent).toEqual([])
    expect(createDocument).not.toHaveBeenCalled()
  })

  it.each(['playing', 'loading'])('%s: pauses', async (status) => {
    offscreenOpen = true
    docStatus = status
    await hook().onCommand('toggle-play')
    await flush()
    expect(commands()).toEqual([{ type: 'cmd/pause' }])
    expect(tabSent).toEqual([])
  })

  it('paused: resumes', async () => {
    offscreenOpen = true
    docStatus = 'paused'
    await hook().onCommand('toggle-play')
    await flush()
    expect(commands()).toEqual([{ type: 'cmd/resume' }])
  })

  it('a second toggle-play while the first is still reading the tab is ignored (one read, not two)', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const tabs = chrome.tabs as unknown as { sendMessage: (tabId: number, msg: Msg) => Promise<unknown> }
    const real = tabs.sendMessage
    tabs.sendMessage = async (tabId, msg) => {
      if (msg.type === 'content/extract') await gate // a slow page
      return real(tabId, msg)
    }
    const first = hook().onCommand('toggle-play')
    await flush()
    const second = hook().onCommand('toggle-play')
    await flush()
    release()
    await Promise.all([first, second])
    await flush()
    expect(extracts()).toEqual([[7, 'selection'], [7, 'page']])
    expect(commands().filter((m) => m.type === 'cmd/read')).toHaveLength(1)
  })

  it('after a read started, toggle-play works again (the guard is released)', async () => {
    await hook().onCommand('toggle-play')
    await flush()
    expect(commands().filter((m) => m.type === 'cmd/read')).toHaveLength(1)
    offscreenOpen = true
    docStatus = 'playing'
    await hook().onCommand('toggle-play')
    await flush()
    expect(commands().at(-1)).toEqual({ type: 'cmd/pause' })
  })

  it('paused with the document closed: restores the stored snapshot and resumes', async () => {
    await storePausedSnapshot()
    await hook().onCommand('toggle-play')
    await flush()
    expect(createDocument).toHaveBeenCalledTimes(1)
    expect(commands()).toEqual([
      { type: 'cmd/restore', items, index: 1, sourceTabId: 7 },
      { type: 'cmd/resume' },
    ])
    expect(tabSent).toEqual([])
  })

  it('error mid-read (total > 0): retries the failed sentence with cmd/resume, no re-extraction', async () => {
    offscreenOpen = true
    docStatus = 'error'
    await hook().onCommand('toggle-play')
    await flush()
    expect(commands()).toEqual([{ type: 'cmd/resume' }])
    expect(extracts()).toEqual([])
  })

  it('error with nothing loaded (total 0): reads again', async () => {
    offscreenOpen = true
    docStatus = 'error'
    docTotal = 0
    await hook().onCommand('toggle-play')
    await flush()
    expect(extracts()).toEqual([[7, 'selection'], [7, 'page']])
  })
})

describe('next-sentence / prev-sentence', () => {
  it.each([
    ['next-sentence', 'cmd/next'],
    ['prev-sentence', 'cmd/prev'],
  ])('%s sends %s while a read is active', async (command, type) => {
    for (const status of ['playing', 'loading', 'paused']) {
      offscreenOpen = true
      docStatus = status
      sent.length = 0
      await hook().onCommand(command)
      await flush()
      expect(commands()).toEqual([{ type }])
    }
  })

  it('sends nothing and creates no document while idle', async () => {
    for (const command of ['next-sentence', 'prev-sentence']) await hook().onCommand(command)
    await flush()
    expect(sent).toEqual([])
    expect(createDocument).not.toHaveBeenCalled()
  })

  it('sends nothing when the document reports idle, or an error with nothing loaded', async () => {
    offscreenOpen = true
    docStatus = 'idle'
    await hook().onCommand('next-sentence')
    docStatus = 'error'
    docTotal = 0
    await hook().onCommand('next-sentence')
    await flush()
    expect(commands()).toEqual([])
  })

  it('moves on after a mid-read error (skips the failed sentence)', async () => {
    offscreenOpen = true
    docStatus = 'error'
    await hook().onCommand('next-sentence')
    await flush()
    expect(commands()).toEqual([{ type: 'cmd/next' }])
  })

  it('with only a stored paused snapshot: restores it and moves on', async () => {
    await storePausedSnapshot()
    await hook().onCommand('next-sentence')
    await flush()
    expect(commands()).toEqual([{ type: 'cmd/restore', items, index: 1, sourceTabId: 7 }, { type: 'cmd/next' }])
  })

  it('ignores unknown commands', async () => {
    offscreenOpen = true
    await hook().onCommand('something-else')
    await flush()
    expect(commands()).toEqual([])
  })
})

describe('tab/read with mode auto', () => {
  it('reads the selection, else the page (the same path toggle-play uses)', async () => {
    const listeners: Listener[] = []
    ;(chrome.runtime as unknown as { onMessage: unknown }).onMessage = { addListener: (l: Listener) => listeners.push(l) }
    vi.resetModules()
    await import('../../../src/background/index')
    listeners[0]!({ type: 'tab/read', tabId: 5, mode: 'auto' }, {}, () => {})
    await flush()
    expect(extracts()).toEqual([[5, 'selection'], [5, 'page']])
    expect(commands()).toEqual([{ type: 'cmd/read', items, sourceTabId: 5 }])
  })
})

describe('the extension\'s own PDF viewer tab', () => {
  const VIEWER = 'chrome-extension://ext/src/pages/pdf/viewer.html?src=http%3A%2F%2Flocalhost%2Fa.pdf#p2'
  let executeScript: ReturnType<typeof vi.fn>
  /** What the viewer answers viewer/read with; a function may throw (viewer closed or not listening). */
  let viewerReply: () => unknown

  beforeEach(() => {
    executeScript = vi.fn(async () => [])
    ;(chrome.scripting as unknown as Record<string, unknown>).executeScript = executeScript
    viewerReply = () => ({ started: true })
    const tabs = chrome.tabs as unknown as Record<string, unknown>
    tabs.get = async (id: number) => ({ id, url: id === 7 || id === 9 ? VIEWER : `http://localhost/${id}` })
    tabs.sendMessage = vi.fn(async (tabId: number, msg: Msg) => {
      tabSent.push({ tabId, msg })
      if (msg.type === 'viewer/read') return viewerReply()
      return msg.type === 'content/extract' ? replies[msg.mode as 'page' | 'selection'] : undefined
    })
  })

  const toViewer = () => tabSent.filter((t) => t.msg.type === 'viewer/read')

  it('toggle-play while idle asks the viewer to read (no selection attempt), without injecting or an error', async () => {
    await hook().onCommand('toggle-play')
    await flush()
    expect(tabSent).toEqual([{ tabId: 7, msg: { type: 'viewer/read', mode: 'auto' } }])
    expect(executeScript).not.toHaveBeenCalled()
    expect(sent).toEqual([]) // the viewer sends cmd/read itself; no evt/state error from the worker
    expect(createDocument).not.toHaveBeenCalled()
  })

  it('toggle-play while playing or paused is unchanged (pause / resume)', async () => {
    offscreenOpen = true
    docStatus = 'playing'
    await hook().onCommand('toggle-play')
    docStatus = 'paused'
    await hook().onCommand('toggle-play')
    await flush()
    expect(commands()).toEqual([{ type: 'cmd/pause' }, { type: 'cmd/resume' }])
    expect(toViewer()).toEqual([])
  })

  it.each([
    ['read-page', 'page'],
    ['read-selection', 'selection'],
  ])('menu %s on the viewer tab sends viewer/read with mode %s', async (menuItemId, mode) => {
    await hook().onContextMenuClicked({ menuItemId }, { id: 9 })
    await flush()
    expect(tabSent).toEqual([{ tabId: 9, msg: { type: 'viewer/read', mode } }])
    expect(executeScript).not.toHaveBeenCalled()
    expect(sent).toEqual([])
  })

  it('tab/read for the viewer tab takes the same route', async () => {
    const listeners: Listener[] = []
    ;(chrome.runtime as unknown as { onMessage: unknown }).onMessage = { addListener: (l: Listener) => listeners.push(l) }
    vi.resetModules()
    await import('../../../src/background/index')
    listeners[0]!({ type: 'tab/read', tabId: 7, mode: 'page' }, {}, () => {})
    await flush()
    expect(toViewer()).toEqual([{ tabId: 7, msg: { type: 'viewer/read', mode: 'page' } }])
    expect(executeScript).not.toHaveBeenCalled()
  })

  it('a viewer that does not answer (closed or still starting) gets one clear error state', async () => {
    viewerReply = () => { throw new Error('Could not establish connection. Receiving end does not exist.') }
    await hook().onCommand('toggle-play')
    await flush()
    expect(sent).toEqual([
      {
        type: 'evt/state',
        state: expect.objectContaining({
          status: 'error',
          error: { kind: 'no-text', message: 'The reader is not ready yet. Try again in a moment.' },
        }),
        sourceTabId: 7,
      },
    ])
    expect(executeScript).not.toHaveBeenCalled()
  })

  it('a viewer that has nothing to read yet answers itself: the worker adds no error', async () => {
    viewerReply = () => ({ started: false })
    await hook().onCommand('toggle-play')
    await flush()
    expect(sent).toEqual([])
  })

  it('a normal tab is unchanged: injection and extraction', async () => {
    await hook().onContextMenuClicked({ menuItemId: 'read-page' }, { id: 4 })
    await flush()
    expect(executeScript).toHaveBeenCalledTimes(1)
    expect(extracts()).toEqual([[4, 'page']])
    expect(toViewer()).toEqual([])
  })

  it('a look-alike URL from another extension or a web page is not the viewer', async () => {
    const tabs = chrome.tabs as unknown as Record<string, unknown>
    tabs.get = async (id: number) => ({ id, url: 'chrome-extension://other/src/pages/pdf/viewer.html' })
    await hook().onContextMenuClicked({ menuItemId: 'read-page' }, { id: 4 })
    await flush()
    expect(toViewer()).toEqual([])
    expect(executeScript).toHaveBeenCalledTimes(1)
  })
})
